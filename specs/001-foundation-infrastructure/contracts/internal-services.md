# Contract: Internal Infrastructure Services

**Scope**: Phase 0 shared primitives consumed by all later feature modules | **Source**: [spec.md](../spec.md) FR-011–FR-015; Clarifications Session 2026-08-24 | **Data model**: [data-model.md](../data-model.md)

These are the TypeScript-level contracts of the two global services exported by `RedisModule`. They are internal interfaces (not HTTP); they exist so later phases (slot booking, dashboards, token blocklists) consume stable primitives without modifying bootstrap code (FR-004).

## CacheService (`src/modules/redis/redis.service.ts`)

Ephemeral key-value storage with automatic expiry and atomic increment.

```typescript
interface CacheService {
  /** Store a value. If ttlSeconds is provided it MUST be > 0 — zero/negative is rejected at the boundary. */
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;

  /** Retrieve a value; returns null when absent or expired. */
  get(key: string): Promise<string | null>;

  /** Delete a key if present. Idempotent. */
  del(key: string): Promise<void>;

  /** Set/refresh expiry on an existing key. */
  expire(key: string, ttlSeconds: number): Promise<void>;

  /** Atomic increment by delta (delta may be negative). Returns the post-increment value.
   *  Concurrent increments never lose updates. Missing key starts from 0. */
  incrementBy(key: string, delta?: number): Promise<number>;
}
```

**Error semantics (binding)**:
- Backing-store unavailability ⇒ every method rejects with an explicit `CacheStoreUnavailableError`.
- The service MUST NOT queue silently, fake success, or crash the process (FR-015).
- Expired keys behave as absent on read (US4-1) without manual cleanup.

## DistributedLockService (`src/modules/redis/distributed-lock.service.ts`)

Named mutual-exclusion locks, safe across service instances. **Pure try-lock semantics** — acquisition against a held lock fails immediately; there is no waiting or retry parameter.

```typescript
interface AcquireResult {
  acquired: boolean;
  /** Present only when acquired === true. Required to release; treat as opaque. */
  holderToken?: string;
}

interface DistributedLockService {
  /** Attempt immediate acquisition of a named lock.
   *  @param name     Lock identity
   *  @param ttlMs    Mandatory positive lock time-to-live in milliseconds;
   *                  the lock auto-expires after this window even if the holder crashes.
   *  Returns { acquired: false } immediately when the lock is held by anyone. */
  acquire(name: string, options: { ttlMs: number }): Promise<AcquireResult>;

  /** Release using the holder token returned by acquire().
   *  Resolves true when released by the current owner;
   *  resolves false (explicit failure) for foreign/expired release attempts —
   *  the original holder retains ownership in that case. */
  release(name: string, holderToken: string): Promise<boolean>;
}
```

**Guarantees (binding)**:
- Across any number of simultaneous contenders for one free lock, exactly one `acquire` resolves `{ acquired: true }`; all others resolve `{ acquired: false }` immediately (SC-004).
- A crashed holder's lock becomes acquirable again once `ttlMs` elapses — no permanent deadlock (US4-4).
- Release succeeds only with the exact current holder token; expired or foreign releases fail explicitly and leave ownership unchanged (FR-014, US4-5).
- Backing-store unavailability ⇒ methods reject with an explicit `CacheStoreUnavailableError` (same semantics as CacheService).

## PrismaService (`src/modules/prisma/prisma.service.ts`)

Connection lifecycle wrapper around the Prisma client, exported globally.

```typescript
interface PrismaService {
  /** Connects during module initialization (onModuleInit). */
  onModuleInit(): Promise<void>;

  /** Disconnects cleanly during graceful shutdown (onModuleDestroy / enableShutdownHooks). */
  onModuleDestroy(): Promise<void>;

  /** Multi-step writes execute inside database transactions so partial failures
   *  leave no half-applied state (FR-010). Exposes the client's transaction API. */
}
```

**Rules (binding)**:
- Connection pooling, transparent recovery after transient loss, and clean shutdown release are managed here (FR-009).
- Schema changes NEVER originate from this service at runtime — migrations are applied exclusively via explicit CLI commands (FR-022).
