import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';

import {
  CacheInvalidTtlError,
  CacheStoreUnavailableError,
  isConnectivityFailure,
} from './errors';
import { REDIS_CLIENT } from './redis.service';

export interface AcquireResult {
  acquired: boolean;
  /** Present only when acquired === true. Required to release; treat as opaque. */
  holderToken?: string;
}

const LOCK_KEY_PREFIX = 'lock:';

/** Lock identity namespaced away from cache keys. */
export function buildLockKey(name: string): string {
  return `${LOCK_KEY_PREFIX}${name}`;
}

/** Fresh crypto-random holder token per successful acquisition. */
export function generateHolderToken(): string {
  return randomUUID();
}

/** TTL must be a positive integer number of milliseconds (mandatory per acquire). */
export function isPositiveIntegerTtl(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/** Maps the reply of `SET key token NX PX ttl` onto the typed acquire result. */
export function mapSetResultToAcquireResult(
  setResult: string | null | undefined,
  holderToken: string,
): AcquireResult {
  if (setResult === 'OK') {
    return { acquired: true, holderToken };
  }
  return { acquired: false };
}

/**
 * Atomic check-and-delete: releases ONLY when the stored token matches the
 * caller's holder token. Foreign or expired release attempts resolve false and
 * leave ownership unchanged (FR-014).
 */
export const RELEASE_IF_OWNER_SCRIPT =
  'if redis.call("GET", KEYS[1]) == ARGV[1] then ' +
  'return redis.call("DEL", KEYS[1]) else return 0 end';

/**
 * Pure try-lock distributed locking over real Redis (R-007):
 * - acquire = SET <name> <uuid> NX PX <ttlMs> — atomic across instances with
 *   automatic expiry so crashed holders cannot deadlock (US4-4);
 * - release = token-gated Lua compare-and-delete;
 * - NO waiting, NO retry loops — held locks fail immediately (FR-13 clarification,
 *   SC-004).
 */
@Injectable()
export class DistributedLockService {
  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis) {}

  async acquire(name: string, options: { ttlMs: number }): Promise<AcquireResult> {
    const { ttlMs } = options;
    if (!isPositiveIntegerTtl(ttlMs)) {
      throw new CacheInvalidTtlError('ttlMs must be a positive integer');
    }
    if (this.client.status !== 'ready') {
      throw new CacheStoreUnavailableError(`connection status '${this.client.status}'`);
    }
    const holderToken = generateHolderToken();
    let setResult: string | null;
    try {
      setResult = await this.client.set(
        buildLockKey(name),
        holderToken,
        'PX',
        ttlMs,
        'NX',
      );
    } catch (err) {
      throw this.mapFailure(err);
    }
    return mapSetResultToAcquireResult(setResult, holderToken);
  }

  async release(name: string, holderToken: string): Promise<boolean> {
    if (this.client.status !== 'ready') {
      throw new CacheStoreUnavailableError(`connection status '${this.client.status}'`);
    }
    let deleted: unknown;
    try {
      deleted = await this.client.eval(
        RELEASE_IF_OWNER_SCRIPT,
        1,
        buildLockKey(name),
        holderToken,
      );
    } catch (err) {
      throw this.mapFailure(err);
    }
    return deleted === 1;
  }

  private mapFailure(err: unknown): Error {
    if (err instanceof CacheInvalidTtlError || err instanceof CacheStoreUnavailableError) {
      return err as Error;
    }
    if (isConnectivityFailure(err) || this.client.status !== 'ready') {
      const message = err instanceof Error ? err.message : String(err);
      return new CacheStoreUnavailableError(message);
    }
    return err as Error;
  }
}
