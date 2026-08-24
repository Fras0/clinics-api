import { randomUUID } from 'node:crypto';

import {
  buildLockKey,
  generateHolderToken,
  isPositiveIntegerTtl,
  mapSetResultToAcquireResult,
  RELEASE_IF_OWNER_SCRIPT,
} from '../../src/modules/redis/distributed-lock.service';
import { CacheStoreUnavailableError } from '../../src/modules/redis/errors';

/**
 * US4 pure-logic unit tests (constitution IV): token generation, TTL boundary
 * mapping, and acquire-result typing — NO engine contact whatsoever.
 */
describe('distributed lock pure logic (unit)', () => {
  describe('generateHolderToken', () => {
    it('produces canonical UUID v4-format tokens', () => {
      const token = generateHolderToken();
      expect(token).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    });

    it('generates unique tokens across many invocations', () => {
      const tokens = new Set<string>();
      for (let i = 0; i < 10_000; i += 1) {
        tokens.add(generateHolderToken());
      }
      expect(tokens.size).toBe(10_000);
    });

    it('is the platform crypto UUID generator', () => {
      // Sanity: same format family as crypto.randomUUID.
      expect(generateHolderToken()).toHaveLength(randomUUID().length);
    });
  });

  describe('isPositiveIntegerTtl — TTL boundary rejection mapping', () => {
    it.each([
      [1, true],
      [1000, true],
      [Number.MAX_SAFE_INTEGER, true],
      [0, false],
      [-1, false],
      [-1000, false],
    ])('accepts %s as %s', (input, expected) => {
      expect(isPositiveIntegerTtl(input)).toBe(expected);
    });

    it.each([NaN, Infinity, -Infinity, 1.5, Number.EPSILON])('rejects non-integer %s', (input) => {
      expect(isPositiveIntegerTtl(input)).toBe(false);
    });
  });

  describe('mapSetResultToAcquireResult — acquire-result typing', () => {
    it('maps "OK" to an acquired result carrying the holder token', () => {
      const token = generateHolderToken();
      const result = mapSetResultToAcquireResult('OK', token);
      expect(result.acquired).toBe(true);
      expect(result.holderToken).toBe(token);
    });

    it('maps null (NX not satisfied) to an immediate explicit non-acquisition', () => {
      const result = mapSetResultToAcquireResult(null, generateHolderToken());
      expect(result.acquired).toBe(false);
      expect(result.holderToken).toBeUndefined();
    });

    it('treats any unexpected reply as a failed acquisition', () => {
      expect(mapSetResultToAcquireResult(undefined, generateHolderToken()).acquired).toBe(false);
    });
  });

  describe('key/script construction', () => {
    it('namespaces lock keys away from cache keys', () => {
      expect(buildLockKey('booking:42')).toBe('lock:booking:42');
    });

    it('release script compares stored token before delete (compare-and-delete)', () => {
      const normalized = RELEASE_IF_OWNER_SCRIPT.replace(/\s+/g, ' ').trim();
      expect(normalized).toContain('redis.call("GET"');
      expect(normalized).toContain('== ARGV[1]');
      expect(normalized).toContain('redis.call("DEL"');
    });
  });

  describe('CacheStoreUnavailableError typing', () => {
    it('is an Error subclass with an explicit name for caller discrimination', () => {
      const err = new CacheStoreUnavailableError('PING failed');
      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe('CacheStoreUnavailableError');
      expect(err.message).toContain('PING failed');
    });
  });
});
