import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';

import { CacheStoreUnavailableError } from '../../src/modules/redis/errors';
import { CACHE_STORE } from '../../src/modules/redis/redis.module';
import {
  REVOCATION_KEY_PREFIX,
  RevocationRegistryService,
  type RevocationStore,
} from '../../src/modules/auth/revocation-registry.service';
import { RevocationCheckUnavailableError } from '../../src/modules/auth/errors';

interface StoredEntry {
  value: string;
  ttlSeconds?: number;
}

/** In-memory stand-in for the CACHE_STORE port — NO engine contact (constitution IV). */
class StubRevocationStore implements RevocationStore {
  readonly entries = new Map<string, StoredEntry>();
  private broken = false;

  breakStore(): void {
    this.broken = true;
  }

  repairStore(): void {
    this.broken = false;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.broken) {
      throw new CacheStoreUnavailableError('stub store offline');
    }
    this.entries.set(key, { value, ttlSeconds });
  }

  async get(key: string): Promise<string | null> {
    if (this.broken) {
      throw new CacheStoreUnavailableError('stub store offline');
    }
    const entry = this.entries.get(key);
    return entry === undefined ? null : entry.value;
  }
}

describe('RevocationRegistryService (unit)', () => {
  let moduleRef: TestingModule;
  let service: RevocationRegistryService;
  let store: StubRevocationStore;

  beforeEach(async () => {
    store = new StubRevocationStore();
    moduleRef = await Test.createTestingModule({
      providers: [RevocationRegistryService, { provide: CACHE_STORE, useValue: store }],
    }).compile();
    service = moduleRef.get(RevocationRegistryService);
  });

  describe('revoke — key layout, value, and TTL handling', () => {
    it('writes auth:revoked:{jti} keyed by the credential id with the session id as value', async () => {
      await service.revoke('jti-abc', 'sid-123', 300);

      expect(store.entries.has(`${REVOCATION_KEY_PREFIX}:jti-abc`)).toBe(true);
      expect(store.entries.get(`${REVOCATION_KEY_PREFIX}:jti-abc`)).toEqual({
        value: 'sid-123',
        ttlSeconds: 300,
      });
    });

    it('floors the remaining validity to whole seconds (TTL = floor(exp − now))', async () => {
      await service.revoke('jti-floor', 'sid-x', 10.7);

      expect(store.entries.get(`${REVOCATION_KEY_PREFIX}:jti-floor`)).toMatchObject({
        ttlSeconds: 10,
      });
    });

    it.each([0, -1, -500])('writes NOTHING when remaining validity is %s s', async (raw) => {
      await service.revoke('jti-expired', 'sid-y', raw);

      expect(store.entries.size).toBe(0);
    });

    it('keeps every written entry bounded below by 1 second', async () => {
      await service.revoke('jti-min', 'sid-z', 1);

      expect(store.entries.get(`${REVOCATION_KEY_PREFIX}:jti-min`)).toMatchObject({
        ttlSeconds: 1,
      });
    });
  });

  describe('isRevoked', () => {
    it('answers true once a live revocation entry exists for the credential', async () => {
      await service.revoke('jti-live', 'sid-live', 60);

      await expect(service.isRevoked('jti-live')).resolves.toBe(true);
    });

    it('answers false for credentials with no entry', async () => {
      await expect(service.isRevoked('jti-unknown')).resolves.toBe(false);
    });
  });

  describe('store unavailability (fail-closed signal)', () => {
    it('maps read failures to RevocationCheckUnavailableError — never a silent false', async () => {
      store.breakStore();

      await expect(service.isRevoked('jti-any')).rejects.toBeInstanceOf(
        RevocationCheckUnavailableError,
      );
    });

    it('maps write failures to RevocationCheckUnavailableError', async () => {
      store.breakStore();

      await expect(service.revoke('jti-any', 'sid-any', 60)).rejects.toBeInstanceOf(
        RevocationCheckUnavailableError,
      );
    });

    it('recovers cleanly once the store becomes reachable again', async () => {
      store.breakStore();
      await expect(service.isRevoked('jti-any')).rejects.toBeInstanceOf(
        RevocationCheckUnavailableError,
      );
      store.repairStore();
      await service.revoke('jti-any', 'sid-any', 30);

      await expect(service.isRevoked('jti-any')).resolves.toBe(true);
    });
  });
});
