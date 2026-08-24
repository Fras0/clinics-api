# Data Model: Phase 0 — Foundation & Infrastructure

**Branch**: `001-foundation-infrastructure` | **Date**: 2026-08-24 | **Spec**: [spec.md](./spec.md)

Phase 0 introduces **no business tables** (spec assumption: "No business tables beyond what health verification requires"). Entities below are runtime/config constructs; the only persistent structures are Prisma's migration-history bookkeeping. Later phases extend `prisma/schema.prisma` via new ordered migrations.

## Entity: ApplicationConfiguration

The validated snapshot of runtime settings. Exists only as a verified whole (FR-001) — constructed exclusively from a Zod-validated parse of the process environment at bootstrap.

| Field | Type | Constraints / Source |
|---|---|---|
| `nodeEnv` | `'development' \| 'test' \| 'production'` | env `NODE_ENV`; required, enum-validated |
| `port` | `number` | env `PORT`; integer 1–65535; default `3000` |
| `databaseUrl` | `string` (PostgreSQL URI) | env `DATABASE_URL`; required, format-validated |
| `redisUrl` | `string` (Redis URI) | env `REDIS_URL`; required, format-validated |

Rules:
- Validation collects **all** issues into one report; startup aborts non-zero if any exist (FR-001, SC-001).
- Environment-specific defaults documented per environment (FR-002).
- Snapshot is immutable after construction and injected wherever settings are needed.

## Entity: HealthReport

Aggregate produced per request by `HealthService`. Overall status derived from component probes with bounded timeouts.

| Field | Type | Notes |
|---|---|---|
| `status` | `'healthy' \| 'degraded' \| 'unhealthy'` | Derived — see state mapping below |
| `components.database` | `'up' \| 'down'` | Critical dependency (Prisma `SELECT 1`) |
| `components.cacheLockStore` | `'up' \| 'down'` | Non-critical dependency (Redis `PING`) |

**State transition / mapping rules** (per Clarifications):

| database | cacheLockStore | status | HTTP |
|---|---|---|---|
| up | up | `healthy` | 200 |
| up | down | `degraded` | 200 |
| down | up/down | `unhealthy` | 503 |

- Probes run concurrently at request time; each bounded (default 2 s timeout → treated as `down`, never hangs).
- Failure to flip within 5 s of an outage violates SC-003.

## Entity: MigrationDefinition

One ordered, versioned schema change. Represented on disk as a timestamped folder under `prisma/migrations/` (`migration.sql`) plus exactly-once application tracking in the relational store.

| Aspect | Representation | Rules |
|---|---|---|
| Ordering | Lexicographic timestamp prefix of folder name | Applied in order, oldest first |
| Identity | Folder name (e.g., `20260824000000_init`) | Unique per history |
| Application record | Row in `_prisma_migrations` | Exactly once per database (FR-007) |
| Replay | Full set applied to empty DB = complete working schema | Re-run changes nothing (FR-008, SC-008) |
| Execution | Explicit CLI command only (`migrate dev` / `migrate deploy`) | Never triggered by application startup (FR-022) |

## Entity: CacheEntry

A keyed ephemeral value owned by no specific module; backed by Redis string keys.

| Field/Op | Type | Rules |
|---|---|---|
| `key` | `string` | Namespaced key; caller-owned |
| `value` | `string` | Opaque to the service |
| `ttlSeconds?` | positive integer | Optional expiry; **must be > 0 when provided** — zero/negative rejected at boundary (edge case), never stored forever or ambiguously |
| ops | `set(key, value, ttl?)`, `get(key): value \| null`, `del(key)`, `expire(key, ttl)`, `incrementBy(key, delta): number` | `increment` is atomic (no lost updates under concurrency — US4-2); expired entries become unretrievable without manual cleanup (FR-012, US4-1) |
| failure mode | explicit rejection | Store unreachable ⇒ operations reject explicitly; no silent success, no service crash (FR-015) |

## Entity: DistributedLock

Named mutual-exclusion token guaranteeing at-most-one holder across all instances; pure try-lock semantics (Clarifications).

| Field | Type | Rules |
|---|---|---|
| `name` | `string` | Lock identity, namespaced |
| `holderToken` | UUID (crypto-random) | Fresh per successful acquire; release authorized only by exact token match |
| `ttlMs` | positive integer, caller-specified | Mandatory per acquisition; automatic expiry prevents permanent deadlock if holder crashes (US4-4) |

**Lifecycle**: `free → acquired (SET NX PX succeeds) → released (token-matched delete) | expired (TTL elapses)`.

- Acquisition against held/expired-lock race returns immediate explicit `{ acquired: false }` — no waiting, no retry (FR-013 clarification).
- Release by non-owner or after expiry fails explicitly; current owner retains lock (FR-014, US4-5).

## Entity: MessageCatalog

Per-locale collection of message keys and translations.

| Attribute | Value |
|---|---|
| Locales | `en`, `ar` only for v1 |
| Files | `src/i18n/{en,ar}/validation.json`, `errors.json` |
| Parity rule | Key sets must be identical across locales; divergence fails the automated verification gate (FR-017) |
| Resolution | Per request via `x-custom-lang` then `accept-language`; default/fallback `en`; malformed/unsupported tags fall back without rejecting (FR-018) |

## Entity: ErrorResponse

Single standardized error envelope used for every client-facing failure (validation, business exception, unknown route, unparseable body, internal fault).

| Field | Type | Notes |
|---|---|---|
| `statusCode` | number | Mirrors HTTP status |
| `message` | string | Localized human-readable message resolved from catalog |
| `error` | string | Category label — Phase 0 set: `VALIDATION_ERROR`, `NOT_FOUND`, `INTERNAL_SERVER_ERROR` (extensible) |
| `timestamp` | ISO-8601 UTC | Time of response production |
| `path` | string | Request path |

Internal diagnostics never appear in any field (FR-021); unexpected faults yield generic localized messages.
