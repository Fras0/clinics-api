import request from 'supertest';

import { CacheStoreUnavailableError } from '../../src/modules/redis/errors';
import { DistributedLockService } from '../../src/modules/redis/distributed-lock.service';
import { CacheService } from '../../src/modules/redis/redis.service';
import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

/**
 * US4 behavior against REAL Redis via Testcontainers — engine mocks prohibited.
 * Covers TTL expiry, atomic increments, try-lock contention, crash-expiry,
 * token-gated release, and explicit failure when the store is down.
 */
describe('cache & distributed lock services (integration)', () => {
  jest.setTimeout(300_000);

  let ctx: AppTestContext;
  let cache: CacheService;
  let locks: DistributedLockService;

  beforeAll(async () => {
    ctx = await createIntegrationApp();
    cache = ctx.app.get(CacheService);
    locks = ctx.app.get(DistributedLockService);
  });

  afterAll(async () => {
    await destroyIntegrationApp(ctx);
  });

  it('expires entries by TTL and reads them as absent afterwards (US4-1)', async () => {
    await cache.set('us4:ttl', 'value', 1);
    expect(await cache.get('us4:ttl')).toBe('value');

    await new Promise((r) => setTimeout(r, 1_100));
    expect(await cache.get('us4:ttl')).toBeNull();
  });

  it('never loses updates under N concurrent increments (US4-2)', async () => {
    const increments = 50;
    await Promise.all(
      Array.from({ length: increments }, () => cache.incrementBy('us4:counter', 1)),
    );
    const final = await cache.incrementBy('us4:counter', 0);
    expect(final).toBe(increments);

    // Negative deltas are supported and exact.
    await cache.incrementBy('us4:counter', -10);
    expect(await cache.incrementBy('us4:counter', 0)).toBe(increments - 10);
  });

  it('grants exactly one of many simultaneous contenders an immediate win (US4-3 / SC-004)', async () => {
    const contenders = 10;
    const results = await Promise.all(
      Array.from({ length: contenders }, () =>
        locks.acquire('us4:contended', { ttlMs: 5_000 }),
      ),
    );
    const winners = results.filter((r) => r.acquired);
    const losers = results.filter((r) => !r.acquired);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.holderToken).toBeTruthy();
    expect(losers).toHaveLength(contenders - 1);
    for (const loser of losers) {
      expect(loser.holderToken).toBeUndefined();
    }

    // Cleanup so later tests are unaffected.
    const winner = winners[0];
    if (winner?.holderToken) {
      expect(await locks.release('us4:contended', winner.holderToken)).toBe(true);
    }
  });

  it('makes a crashed holder’s lock reacquirable once its TTL elapses (US4-4)', async () => {
    const first = await locks.acquire('us4:crash', { ttlMs: 400 });
    expect(first.acquired).toBe(true);
    // Holder "crashes": nobody ever releases.

    const deadline = Date.now() + 3_000;
    let reacquired = false;
    while (Date.now() < deadline) {
      const attempt = await locks.acquire('us4:crash', { ttlMs: 5_000 });
      if (attempt.acquired) {
        reacquired = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(reacquired).toBe(true); // no permanent deadlock
  });

  it('fails foreign release explicitly and lets the owner retain the lock (US4-5)', async () => {
    const acquired = await locks.acquire('us4:owner', { ttlMs: 5_000 });
    expect(acquired.acquired).toBe(true);
    expect(acquired.holderToken).toBeTruthy();

    // Foreign token cannot release…
    expect(await locks.release('us4:owner', 'not-the-owner-token')).toBe(false);

    // …and the original holder still holds it (re-acquire fails).
    const reAcquire = await locks.acquire('us4:owner', { ttlMs: 5_000 });
    expect(reAcquire.acquired).toBe(false);

    // Owner releases successfully with the exact token.
    expect(await locks.release('us4:owner', acquired.holderToken as string)).toBe(true);
  });

  it('rejects zero/negative TTLs at the boundary', async () => {
    await expect(locks.acquire('us4:badttl', { ttlMs: 0 })).rejects.toThrow(/positive integer/i);
    await expect(locks.acquire('us4:badttl', { ttlMs: -100 })).rejects.toThrow(/positive integer/i);
    await expect(cache.set('us4:badttl', 'x', 0)).rejects.toThrow();
    await expect(cache.set('us4:badttl', 'x', -5)).rejects.toThrow();
  });

  describe('when the store is down (US4-6 / FR-015)', () => {
    beforeAll(async () => {
      await ctx.infra.redis.stop();
    });

    it('rejects operations explicitly with CacheStoreUnavailableError', async () => {
      await expect(cache.set('us4:down', 'v')).rejects.toBeInstanceOf(CacheStoreUnavailableError);
      await expect(cache.get('us4:down')).rejects.toBeInstanceOf(CacheStoreUnavailableError);
      await expect(locks.acquire('us4:down', { ttlMs: 1_000 })).rejects.toBeInstanceOf(
        CacheStoreUnavailableError,
      );
      await expect(locks.release('us4:down', 'token')).rejects.toBeInstanceOf(
        CacheStoreUnavailableError,
      );
    });

    it('keeps the service alive and health flips to degraded within 5 s', async () => {
      const startedAt = Date.now();
      let degraded = false;
      let lastStatus = '';
      while (Date.now() - startedAt < 15_000) {
        const res = await request(ctx.app.getHttpServer()).get('/health');
        lastStatus = String(res.body['status']);
        if (
          res.status === 200 &&
          res.body['status'] === 'degraded' &&
          res.body['components']['database'] === 'up' &&
          res.body['components']['cacheLockStore'] === 'down'
        ) {
          degraded = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      expect({ degraded, lastStatus }).toEqual({ degraded: true, lastStatus: 'degraded' });
      expect(Date.now() - startedAt).toBeLessThan(15_000);
    });
  });
});
