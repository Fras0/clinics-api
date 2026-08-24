# Research & Decisions: Phase 0 — Foundation & Infrastructure

**Branch**: `001-foundation-infrastructure` | **Date**: 2026-08-24
**Input**: [spec.md](./spec.md) (incl. Clarifications Session 2026-08-24), `.specify/memory/constitution.md`, `PLAN.md`

All Technical Context unknowns resolved. Technology stack is normatively fixed by the constitution; research therefore resolves *versions*, *integration patterns*, and *behavioral mechanics* rather than stack selection.

## R-001: Node.js runtime version

- **Decision**: Node.js 24 LTS ("Krypton"), pinned via `engines` + CI matrix.
- **Rationale**: As of 2026-08, Node 24 is the Active LTS line (LTS since 2025-10-28, EOL 2028-04-30) — maximum remaining support window for a new production service; Prisma 7 and NestJS 11 fully support it.
- **Alternatives considered**:
  - Node 22 LTS — already in Maintenance LTS (EOL 2027-04-30); shorter runway, no benefit for greenfield.
  - Node 26 Current — not LTS until 2026-10-28; rejected for production readiness.

## R-002: NestJS major version

- **Decision**: NestJS 11.x (latest stable major at implementation start; pin exact minor at scaffold time).
- **Rationale**: Constitution mandates NestJS; v11 is the current stable major with mature `@nestjs/config`, global pipes/filters, and lifecycle-hook support needed for connection management.
- **Alternatives considered**: v10 (older maintenance path), waiting for a future major (no release-blocking features required).

## R-003: Configuration validation mechanism (Zod) with aggregate failure reporting

- **Decision**: `@nestjs/config` custom `validate` function backed by a Zod schema (`src/config/env.schema.ts`). Schema parses the whole environment once; on failure, all Zod issues are flattened into a single startup report listing every missing/invalid setting, then the process exits non-zero.
- **Rationale**: Satisfies FR-001/SC-001 (100% of offenders named in one pass within 10 s). Zod's issue aggregation makes "collect all errors" natural. PLAN.md SPEC-001 explicitly prescribes Zod for env validation. Validated result is exposed as one typed snapshot (`ApplicationConfiguration`) — never partially valid.
- **Alternatives considered**:
  - class-validator config DTO — constitution reserves class-validator for request DTOs; per-field error aggregation is less ergonomic here.
  - Joi/envalid — adds a second validation idiom; Zod is specified in PLAN.md.

## R-004: Request-boundary validation

- **Decision**: `class-validator` + `class-transformer` DTOs enforced by a global `I18nValidationPipe` (ValidationPipe wrapped with nestjs-i18n translator); rejections mapped to localized field-level messages in the uniform envelope.
- **Rationale**: Constitution Principle III names class-validator via the global ValidationPipe normatively. Zod remains confined to configuration validation (R-003).
- **Alternatives considered**: Zod DTO pipelines — rejected (constitution amendment would be required; no compensating benefit).

## R-005: Prisma version and migration workflow

- **Decision**: Prisma ORM 7.x stable line (7.9.x current). Migrations applied exclusively via explicit commands: `prisma migrate dev` (authoring, development) / `prisma migrate deploy` (test, production). The application never executes DDL at boot.
- **Rationale**: v8 is release-candidate only (8.0.0-rc.x as of 2026-08) — unstable for a foundation phase. `migrate deploy` replays the ordered migration history recorded in `_prisma_migrations`, giving exactly-once application per database (idempotent re-runs change nothing → FR-008/SC-008) and satisfying FR-007/FR-022 (explicit command only, no startup DDL).
- **Alternatives considered**: Prisma 8 RC — premature adoption risk on the foundational phase; `db push` — rejected (no migration history, violates FR-007); boot-time auto-migration — prohibited by FR-022 clarification.

## R-006: Redis client and connection-failure semantics

- **Decision**: `ioredis` with: `enableOfflineQueue: false`, bounded `retryStrategy` (exponential backoff, capped), `maxRetriesPerRequest: 1`. Connection established during module init so `/health` reflects real state from first request.
- **Rationale**: Disabling the offline queue guarantees commands reject immediately while disconnected — callers get explicit failures instead of silent queuing (FR-015, US4-6). Auto-reconnect satisfies transient-loss recovery without service restart. PLAN.md SPEC-002 mandates ioredis.
- **Alternatives considered**: `node-redis` client — rejected (PLAN.md specifies ioredis); offline queue enabled — rejected (silently buffers writes during outage, masking failures FR-015 forbids).

## R-007: Distributed lock algorithm (pure try-lock)

- **Decision**: Acquire = Redis `SET <lock:name> <holderToken> NX PX <ttlMs>` where `holderToken` is a fresh `crypto.randomUUID()`. Release = Lua script comparing stored token then deleting (atomic check-and-delete). No retry/wait loop of any kind.
- **Rationale**: `NX PX` makes acquisition atomic across instances with automatic expiry (FR-013, US4-4 deadlock prevention). Token-gated Lua release enforces holder-only release — expired/foreign releases fail explicitly (FR-014, US4-5). Ten simultaneous contenders yield exactly one winner and nine immediate explicit failures (SC-004, per Clarifications: pure try-lock, no wait-budget concept).
- **Alternatives considered**: Redlock multi-quorum — rejected (single Redis endpoint in this phase; complexity not demanded by constitution); acquire-with-wait/retry — rejected by clarification (immediate failure mandated).

## R-008: Health check design (three-state contract)

- **Decision**: Custom lightweight `HealthService` + `HealthController` at un-versioned root path `GET /health`. Probes: database = Prisma `SELECT 1`; cache/lock store = Redis `PING`; each wrapped in a bounded timeout (default 2 s, configurable) using `Promise.race`. Overall status mapping: both up → `healthy` (HTTP 200); DB up + store down → `degraded` (HTTP 200); DB down → `unhealthy` (HTTP 503). Response body carries overall status plus per-component status. Endpoint unauthenticated.
- **Rationale**: Implements clarified three-state model exactly, keeps probe timeouts bounded (edge case: health never hangs), and avoids framework abstractions that would fight the precise contract. Un-versioned path keeps load-balancer probes stable across future API versions (FR-003 clarification).
- **Alternatives considered**: `@nestjs/terminus` — capable but its indicator/health-key abstraction obscures the exact degraded-vs-unhealthy mapping and response shape we must guarantee byte-for-byte in contract tests; custom controller is smaller and fully deterministic.

## R-009: Graceful shutdown sequence

- **Decision**: `app.enableShutdownHooks()`; on SIGTERM/SIGINT: stop accepting connections and drain in-flight requests with a bounded drain window (default 10 s, configurable via env), then `PrismaService.$disconnect()`, then `redis.quit()`. Shutdown logs must complete without errors (US1-4).
- **Rationale**: Matches edge-case requirement that in-flight requests finish or terminate within a bounded window and connections close cleanly afterward; NestJS lifecycle hooks give deterministic ordering.

## R-010: Localization setup and parity gate

- **Decision**: `nestjs-i18n` with JSON catalogs under `src/i18n/{en,ar}/` (`validation.json`, `errors.json`), resolvers ordered `HeaderResolver(['x-custom-lang', 'accept-language'])`, `fallbackLanguage: 'en'`. A dedicated Jest parity test walks every catalog key set and fails when en/ar key sets diverge (FR-017 gate). Missing-key rendering is caught in tests; production responses never expose raw keys (fallback envelope rule).
- **Rationale**: Constitution Principle V normative; resolver order lets tests force Arabic regardless of host locale while still honoring standard headers; malformed/unsupported tags fall back to English without rejecting the request (US3-6, edge case).

## R-011: Uniform error envelope and categories

- **Decision**: Envelope `{ statusCode: number, message: string, error: string, timestamp: string(ISO-8601 UTC), path: string }` produced by a single global `HttpExceptionFilter` covering: boundary validation failures, known business exceptions, unknown routes (NotFound), unparseable bodies, and unexpected internal faults (generic localized message; diagnostics logged server-side only). Phase 0 category values: `VALIDATION_ERROR`, `NOT_FOUND`, `INTERNAL_SERVER_ERROR` (extensible enum in later phases).
- **Rationale**: Matches PLAN.md SPEC-003 example shape; one filter guarantees 100% envelope coverage (FR-019/FR-021, SC-005).

## R-012: Test infrastructure strategy

- **Decision**: Testcontainers spins disposable PostgreSQL 16 and Redis 7 containers per integration suite run; Supertest drives the real HTTP app; unit tests restricted to pure logic (config schema aggregation, lock token generation, status-mapping function, TTL math) touching neither engine. A broken-config e2e asserts startup abort lists all offending settings.
- **Rationale**: Constitution Principle IV is non-negotiable (real infrastructure, never engine mocks) and supersedes PLAN.md's suggestion to "mock the Redis client" — pure-logic unit tests simply avoid the client entirely; concurrency correctness (SC-004) is proven against real Redis.
