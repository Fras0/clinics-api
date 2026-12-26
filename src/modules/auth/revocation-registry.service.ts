import { Inject, Injectable } from '@nestjs/common';

import { CACHE_STORE } from '../redis/redis.module';

import { RevocationCheckUnavailableError } from './errors';

/** Redis key namespace for revoked access credentials (data-model.md §2). */
export const REVOCATION_KEY_PREFIX = 'auth:revoked';

/** Redis key namespace for a signed-out session lineage (data-model.md). */
export const SESSION_REVOCATION_KEY_PREFIX = 'auth:revoked-session';

/**
 * Minimal storage port consumed by the registry (contracts/
 * internal-services.md). Bound to `CacheService` by `CACHE_STORE`; unit specs
 * stub exactly this shape — no ioredis coupling.
 */
export interface RevocationStore {
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  get(key: string): Promise<string | null>;
}

function keyFor(credentialId: string): string {
  return `${REVOCATION_KEY_PREFIX}:${credentialId}`;
}

function sessionKeyFor(sessionId: string): string {
  return `${SESSION_REVOCATION_KEY_PREFIX}:${sessionId}`;
}

/**
 * Ephemeral blocklist over Redis keyed by access-credential `jti`
 * (FR-005/006/007). Values are the owning session id (ops correlation only);
 * entries carry TTL = remaining credential validity, clamped to ≥ 1 s, and are
 * never written once validity is exhausted. ANY store failure surfaces as the
 * typed `RevocationCheckUnavailableError` — never a silent allow/deny answer.
 */
@Injectable()
export class RevocationRegistryService {
  constructor(@Inject(CACHE_STORE) private readonly store: RevocationStore) {}

  /** Blocklist one access credential until its natural expiry. */
  async revoke(credentialId: string, sessionId: string, ttlSeconds: number): Promise<void> {
    const remainingSeconds = Math.floor(ttlSeconds);
    if (!Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
      return; // Already expired naturally — expiry alone keeps rejecting it.
    }
    try {
      await this.store.set(keyFor(credentialId), sessionId, Math.max(remainingSeconds, 1));
    } catch (error) {
      throw new RevocationCheckUnavailableError(
        `revoke failed for credential ${credentialId}`,
        error,
      );
    }
  }

  /** True iff a live revocation entry exists for this credential. */
  async isRevoked(credentialId: string): Promise<boolean> {
    let entry: string | null;
    try {
      entry = await this.store.get(keyFor(credentialId));
    } catch (error) {
      throw new RevocationCheckUnavailableError(
        `lookup failed for credential ${credentialId}`,
        error,
      );
    }
    return entry !== null;
  }

  /** Blocklist every access credential of a signed-out session until the access TTL elapses. */
  async revokeSessionId(sessionId: string, ttlSeconds: number): Promise<void> {
    const remainingSeconds = Math.floor(ttlSeconds);
    if (!Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
      return;
    }
    try {
      await this.store.set(sessionKeyFor(sessionId), '1', Math.max(remainingSeconds, 1));
    } catch (error) {
      throw new RevocationCheckUnavailableError(
        `session revoke failed for session ${sessionId}`,
        error,
      );
    }
  }

  /** True iff a live session-revocation entry exists. */
  async isSessionRevoked(sessionId: string): Promise<boolean> {
    let entry: string | null;
    try {
      entry = await this.store.get(sessionKeyFor(sessionId));
    } catch (error) {
      throw new RevocationCheckUnavailableError(
        `session lookup failed for session ${sessionId}`,
        error,
      );
    }
    return entry !== null;
  }
}
