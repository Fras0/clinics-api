import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { CacheInvalidTtlError, CacheStoreUnavailableError, isConnectivityFailure } from './errors';

/**
 * Typed injection token for the live ioredis connection.
 */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

const MAX_RETRY_DELAY_MS = 5_000;
const BASE_RETRY_DELAY_MS = 50;

/**
 * Owns the shared Redis connection (R-006):
 * - `enableOfflineQueue: false`  → commands reject immediately while disconnected
 *   (explicit failures instead of silent queuing, FR-015).
 * - `maxRetriesPerRequest: 1`    → bounded retry per command.
 * - capped exponential `retryStrategy` → transparent post-outage recovery without
 *   unbounded reconnect storms.
 * The process MUST NOT crash on connection errors (US4-6): errors are logged and
 * surfaced to callers as explicit rejections from operations.
 */
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;

  constructor(@Inject(APP_CONFIG) private readonly config: ApplicationConfiguration) {
    this.client = new Redis(config.redisUrl, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      // Bound hangs when the store is paused/partitioned so booking can fail closed (FR-032).
      commandTimeout: Math.max(1_000, config.healthProbeTimeoutMs),
      lazyConnect: false,
      retryStrategy: (times: number) =>
        Math.min(BASE_RETRY_DELAY_MS * 2 ** times, MAX_RETRY_DELAY_MS),
    });
    this.client.on('error', (err: Error) => {
      this.logger.warn(`Redis connection error: ${err.message}`);
    });
  }

  /** Liveness probe used by HealthService (`PING`). */
  async ping(): Promise<void> {
    await this.client.ping();
  }

  /**
   * Establishes the connection during module init (R-006) so `/health` reflects
   * real state from the first request. The wait is bounded: an unreachable store
   * must NOT block startup — the service boots and reports `degraded` (FR-015).
   */
  async onModuleInit(): Promise<void> {
    if (this.client.status === 'ready') {
      return;
    }
    const budgetMs = this.config.healthProbeTimeoutMs * 2;
    await new Promise<void>((resolve) => {
      const onReady = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.client.removeListener('ready', onReady);
        this.logger.warn(
          `Redis not ready within ${budgetMs} ms — continuing (health will report it)`,
        );
        resolve();
      }, budgetMs);
      timer.unref();
      this.client.once('ready', onReady);
    });
    this.logger.log(`Redis connection status: ${this.client.status}`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'end') {
      return;
    }
    // Stop reconnect storms (e.g. after a fail-closed container stop in tests).
    this.client.options.retryStrategy = () => null;
    try {
      await Promise.race([
        this.client.quit(),
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => resolve(), 2_000);
          timer.unref();
        }),
      ]);
    } catch (err) {
      this.logger.warn(`Redis shutdown: ${String(err instanceof Error ? err.message : err)}`);
    } finally {
      try {
        this.client.disconnect();
      } catch {
        // ignore
      }
      this.logger.log('Redis connection closed');
    }
  }
}

/**
 * Ephemeral key-value storage with automatic expiry and atomic increment
 * (contracts/internal-services.md). Backing-store unavailability ⇒ every method
 * rejects with `CacheStoreUnavailableError` — never queues silently, never fakes
 * success, never crashes the process (FR-015).
 */
@Injectable()
export class CacheService {
  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis) {}

  /** Store a value. ttlSeconds, when provided, MUST be > 0 (boundary rejection). */
  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    return this.run(async () => {
      if (ttlSeconds !== undefined && (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0)) {
        throw new CacheInvalidTtlError('ttlSeconds must be a positive integer when provided');
      }
      if (ttlSeconds === undefined) {
        await this.client.set(key, value);
      } else {
        await this.client.set(key, value, 'EX', ttlSeconds);
      }
    });
  }

  /** Retrieve a value; null when absent or expired. */
  async get(key: string): Promise<string | null> {
    return this.run(() => this.client.get(key));
  }

  /** Delete a key if present. Idempotent. */
  async del(key: string): Promise<void> {
    return this.run(async () => {
      await this.client.del(key);
    });
  }

  /** Set/refresh expiry on an existing key. */
  async expire(key: string, ttlSeconds: number): Promise<void> {
    return this.run(async () => {
      if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
        throw new CacheInvalidTtlError('ttlSeconds must be a positive integer');
      }
      const updated = await this.client.expire(key, ttlSeconds);
      if (updated !== 1 && (await this.client.exists(key)) !== 1) {
        throw new Error(`expire failed: key '${key}' does not exist`);
      }
    });
  }

  /**
   * Atomic increment by delta (may be negative); returns the post-increment value.
   * Missing keys start from 0; concurrent increments never lose updates (US4-2).
   */
  async incrementBy(key: string, delta = 1): Promise<number> {
    return this.run(() => this.client.incrby(key, delta));
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.client.status !== 'ready') {
      throw new CacheStoreUnavailableError(`connection status '${this.client.status}'`);
    }
    try {
      return await operation();
    } catch (err) {
      if (err instanceof CacheInvalidTtlError || err instanceof CacheStoreUnavailableError) {
        throw err;
      }
      if (isConnectivityFailure(err) || this.client.status !== 'ready') {
        throw new CacheStoreUnavailableError(err instanceof Error ? err.message : String(err));
      }
      throw err as Error;
    }
  }
}
