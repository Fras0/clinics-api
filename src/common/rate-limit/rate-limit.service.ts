import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { CacheStoreUnavailableError, isConnectivityFailure } from '../../modules/redis/errors';
import { REDIS_CLIENT } from '../../modules/redis/redis.service';

export type ConsumeBucket = 'clinic' | 'credential' | 'catalog';

export type ConsumeResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

const WINDOW_MS = 60_000;

const CONSUME_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2])
  local retry = math.max(1, math.ceil((oldestScore + window - now) / 1000))
  return {0, retry}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, 0}
`;

const CREDENTIAL_SCRIPT = `
local function refuseWait(key, now, window, limit)
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  local count = redis.call('ZCARD', key)
  if count >= limit then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local oldestScore = tonumber(oldest[2])
    return math.max(1, math.ceil((oldestScore + window - now) / 1000))
  end
  return 0
end

local clinicKey = KEYS[1]
local credKey = KEYS[2]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local clinicLimit = tonumber(ARGV[3])
local credLimit = tonumber(ARGV[4])
local member = ARGV[5]
local clinicWait = refuseWait(clinicKey, now, window, clinicLimit)
local credWait = refuseWait(credKey, now, window, credLimit)
if clinicWait > 0 or credWait > 0 then
  return {0, math.max(clinicWait, credWait), clinicWait, credWait}
end
redis.call('ZADD', clinicKey, now, member)
redis.call('PEXPIRE', clinicKey, window)
redis.call('ZADD', credKey, now, member)
redis.call('PEXPIRE', credKey, window)
return {1, 0, 0, 0}
`;

@Injectable()
export class RateLimitService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  async consume(bucket: ConsumeBucket, client: string, nowMs: number): Promise<ConsumeResult> {
    const raw = await this.evalScript(CONSUME_SCRIPT, 1, [
      this.keyFor(bucket, client),
      String(nowMs),
      String(WINDOW_MS),
      String(this.limitFor(bucket)),
      `${nowMs}:${randomUUID()}`,
    ]);
    return parseConsumeResult(raw);
  }

  async consumeCredentialAttempt(
    client: string,
    nowMs: number,
  ): Promise<ConsumeResult & { refusedBucket?: 'clinic' | 'credential' }> {
    const raw = await this.evalScript(CREDENTIAL_SCRIPT, 2, [
      this.keyFor('clinic', client),
      this.keyFor('credential', client),
      String(nowMs),
      String(WINDOW_MS),
      String(this.config.rateLimitClinicMax),
      String(this.config.rateLimitCredentialMax),
      `${nowMs}:${randomUUID()}`,
    ]);
    const parsed = parseConsumeResult(raw);
    if (parsed.allowed) {
      return parsed;
    }
    const clinicWait = Array.isArray(raw) ? Number(raw[2] ?? 0) : 0;
    const credWait = Array.isArray(raw) ? Number(raw[3] ?? 0) : 0;
    return {
      ...parsed,
      refusedBucket: clinicWait >= credWait ? 'clinic' : 'credential',
    };
  }

  private keyFor(bucket: ConsumeBucket, client: string): string {
    if (bucket === 'clinic') {
      return `rl:clinic:${client}`;
    }
    if (bucket === 'credential') {
      return `rl:cred:${client}`;
    }
    return `rl:docs:${client}`;
  }

  private limitFor(bucket: ConsumeBucket): number {
    if (bucket === 'clinic') {
      return this.config.rateLimitClinicMax;
    }
    if (bucket === 'credential') {
      return this.config.rateLimitCredentialMax;
    }
    return this.config.rateLimitDocsMax;
  }

  private async evalScript(script: string, keyCount: number, args: string[]): Promise<unknown> {
    if (this.redis.status !== 'ready') {
      throw new CacheStoreUnavailableError(`connection status '${this.redis.status}'`);
    }
    try {
      return await this.redis.eval(script, keyCount, ...args);
    } catch (error) {
      if (error instanceof CacheStoreUnavailableError) {
        throw error;
      }
      if (isConnectivityFailure(error) || this.redis.status !== 'ready') {
        throw new CacheStoreUnavailableError(error instanceof Error ? error.message : String(error));
      }
      throw error;
    }
  }
}

function parseConsumeResult(raw: unknown): ConsumeResult {
  if (!Array.isArray(raw) || raw.length < 2) {
    throw new CacheStoreUnavailableError('rate-limit script returned an unexpected result');
  }
  const allowedFlag = Number(raw[0]);
  if (allowedFlag === 1) {
    return { allowed: true };
  }
  const retryAfterSeconds = Math.max(1, Math.ceil(Number(raw[1])));
  return { allowed: false, retryAfterSeconds };
}
