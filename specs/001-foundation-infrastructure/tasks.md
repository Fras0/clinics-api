# Tasks: Phase 0 — Foundation & Infrastructure

**Input**: Design documents from `/specs/001-foundation-infrastructure/`

**Prerequisites**: plan.md ✅ · spec.md ✅ · research.md ✅ · data-model.md ✅ · contracts/ ✅ · quickstart.md ✅

**Tests**: INCLUDED — mandated by `.specify/memory/constitution.md` Principle IV (Test-First, NON-NEGOTIABLE: Red-Green-Refactor; real containers via Testcontainers, engine mocks prohibited). Every story phase writes failing tests BEFORE implementation.

**Organization**: Tasks grouped by user story for independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US4)
- Exact file paths included in every description

## Path Conventions

Single project (NestJS modular monolith) per plan.md: `src/`, `prisma/`, `test/` at repository root.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Scaffold NestJS 11 project on Node.js 24 LTS: initialize `package.json` with pinned `engines`, strict-mode `tsconfig.json`, and the plan.md directory layout (`src/config/`, `src/common/filters/`, `src/common/pipes/`, `src/i18n/en|ar/`, `src/modules/prisma|redis|health/`, `prisma/`, `test/setup|integration|e2e/`); install runtime deps (`@nestjs/common` `@nestjs/core` `@nestjs/platform-express` `@nestjs/config` `nestjs-i18n` `ioredis` `zod` `class-validator` `class-transformer` `@prisma/client`) and dev deps (`prisma` `jest` `ts-jest` `supertest` `@types/supertest` `testcontainers` `eslint` `prettier`)
- [X] T002 [P] Configure quality-gate tooling: ESLint flat config with zero-new-suppression policy and Prettier; add `lint`, `typecheck` (`tsc --noEmit`), `build` scripts to `package.json`
- [X] T003 [P] Configure Jest multi-project runs in `jest.config.ts`: `unit` (default), `integration` (`test/integration/**`), `e2e` (`test/e2e/**`); add `test`, `test:integration`, `test:e2e`, `test:all` scripts
- [X] T004 [P] Create `.env.example` (NODE_ENV, PORT=3000, DATABASE_URL, REDIS_URL) and root `docker-compose.yml` provisioning disposable postgres:16 (:5432) and redis:7 (:6437) for local development
- [X] T005 Initialize `prisma/schema.prisma`: PostgreSQL datasource reading `DATABASE_URL`, `prisma-client-js` generator, empty models block (no business tables in Phase 0 per spec assumption)

**Checkpoint**: Project installs, lints, type-checks, and `docker compose up -d` brings up backing stores.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Connection infrastructure and app shell that ALL user stories depend on

**⚠ CRITICAL**: No user story work can begin until this phase is complete

- [X] T006 Implement `PrismaService` (connect in `onModuleInit`, disconnect in `onModuleDestroy`) and global `PrismaModule` in `src/modules/prisma/prisma.service.ts` and `src/modules/prisma/prisma.module.ts` per contracts/internal-services.md
- [X] T007 Implement Redis connection provider in `src/modules/redis/redis.service.ts` (ioredis instance: `enableOfflineQueue:false`, `maxRetriesPerRequest:1`, capped exponential `retryStrategy`, connect during module init) plus global `RedisModule` skeleton in `src/modules/redis/redis.module.ts`; export a typed injection token for the live connection
- [X] T008 [P] Create Testcontainers lifecycle helpers in `test/setup/containers.ts`: launch disposable PostgreSQL 16 + Redis 7 per suite, expose connection-string overrides, tear down cleanly
- [X] T009 Assemble root module in `src/app.module.ts`: `ConfigModule.forRoot` (validator wired in US1), `PrismaModule`, `RedisModule`; set global business-route prefix `/api/v1` while keeping an un-versioned registration path available for `/health`

**Checkpoint**: App boots against dockerized stores; `/api/v1` namespace active; foundation ready for stories.

---

## Phase 3: User Story 1 — Verified Application Startup & Health Visibility (P1) ★ MVP

**Goal**: Service refuses misconfigured startup with a complete report, exposes public three-state `/health`, and shuts down gracefully.

**Independent Test**: Start with broken config → fast abort naming ALL offenders; start correctly → `/health` returns healthy/degraded/unhealthy per live dependency state; SIGTERM drains cleanly.

### Tests for User Story 1 (write FIRST, verify they FAIL)

- [X] T010 [P] [US1] E2E startup-abort test in `test/e2e/startup-validation.e2e.spec.ts`: spawn process with missing `DATABASE_URL` AND invalid `PORT`; assert non-zero exit, ONE report naming every offender (not first-only), abort < 10 s (SC-001)
- [X] T011 [P] [US1] Integration health-contract tests in `test/integration/health.integration.spec.ts` (uses `test/setup/containers.ts`): healthy ⇒ 200 `{status:"healthy",components…}`; stop Redis ⇒ 200 `degraded` + `cacheLockStore:"down"` within 5 s; stop PostgreSQL ⇒ 503 `unhealthy`; endpoint responds promptly when dependencies hang; assert exact shapes per contracts/health.md

### Implementation for User Story 1

- [X] T012 [P] [US1] Define Zod environment schema in `src/config/env.schema.ts`: `NODE_ENV` enum(development|test|production), `PORT` int 1–65535 default 3000, `DATABASE_URL` URL string, `REDIS_URL` URL string
- [X] T013 [US1] Implement aggregate validation in `src/config/env.validation.ts` (parse whole env once, flatten ALL Zod issues into a single actionable report listing every offending setting) and typed immutable snapshot accessor in `src/config/configuration.ts` (FR-001, never partially valid)
- [X] T014 [US1] Finalize bootstrap ordering in `src/main.ts`: validate env before anything else (abort non-zero on failure), then create app, connect dependencies, then listen; wire the aggregate validator into `ConfigModule.forRoot` in `src/app.module.ts`
- [X] T015 [US1] Implement `HealthService` in `src/modules/health/health.service.ts`: concurrent probes (Prisma `SELECT 1`; Redis `PING`) each raced against bounded timeout (default 2 s, env-overridable), timeout ⇒ `down`; map to overall healthy/degraded/unhealthy per contracts/health.md table
- [X] T016 [US1] Implement `HealthController` (`GET /health`, un-versioned root path, unauthenticated, JSON) in `src/modules/health/health.controller.ts` and register `HealthModule` in `src/app.module.ts` outside the `/api/v1` prefix
- [X] T017 [US1] Complete graceful shutdown in `src/main.ts`: `enableShutdownHooks()` on SIGTERM/SIGINT — stop accepting connections, drain in-flight requests within bounded window (default 10 s, env-overridable), then Prisma `$disconnect()`, then `redis.quit()`; clean shutdown logs (US1-4)

**Checkpoint**: User Story 1 fully functional and independently verifiable — MVP demonstrable.

---

## Phase 4: User Story 2 — Persistence Foundation Ready for Domain Features (P2)

**Goal**: Versioned migration workflow with explicit-command application; pooled, self-recovering, cleanly released connections; atomic multi-step writes.

**Independent Test**: Apply migrations twice to an empty DB → second run changes nothing; kill/restore DB mid-run → later requests succeed without restart.

### Tests for User Story 2 (write FIRST, verify they FAIL)

- [X] T018 [P] [US2] Migration tests in `test/integration/migrations.integration.spec.ts`: full set applied to empty Testcontainers DB produces working schema; immediate re-apply yields zero errors/zero drift (SC-008); additive migration preserves rows in unaffected structures (US2-3)
- [X] T019 [P] [US2] Persistence-behavior tests in `test/integration/persistence.integration.spec.ts`: connection recovers after transient DB outage without service restart (US2-2); multi-statement `$transaction` rolls back completely on injected mid-failure leaving no half-applied state (FR-010)

### Implementation for User Story 2

- [X] T020 [US2] Author the baseline ordered migration via `npx prisma migrate dev --name init`, committing the folder under `prisma/migrations/` (establishes replayable history; FR-007)
- [X] T021 [US2] Add explicit-command scripts to `package.json` (`db:migrate` → `prisma migrate deploy`, `db:migrate:dev` → `prisma migrate dev`) and document in README that migrations NEVER run at boot (FR-022); add a boot-path assertion/comment in `src/main.ts` that no DDL executes on startup
- [X] T022 [US2] Extend `src/modules/prisma/prisma.service.ts` with a typed transactional-execution helper exposing `$transaction` interactive-transactions pattern so feature modules perform atomic multi-row writes consistently (FR-010, constitution II)
- [X] T023 [US2] Harden connection handling in `src/modules/prisma/prisma.service.ts` to satisfy recovery/idempotency tests (pool reuse, transparent post-outage recovery, clean shutdown release) — adjust only if T018/T019 reveal gaps

**Checkpoint**: Stories 1 AND 2 both work independently; persistence base ready for Phases 2–5 features.

---

## Phase 5: User Story 3 — Uniform, Bilingual Error Responses (P2)

**Goal**: One structured envelope for every failure; per-request English/Arabic resolution with English fallback; zero internal detail leakage.

**Independent Test**: Send invalid payload, malformed body, unknown route, forced fault under `Accept-Language: ar` and default → identical envelope shape each time with fully corresponding messages per language.

### Tests for User Story 3 (write FIRST, verify they FAIL)

- [X] T024 [P] [US3] Error-envelope contract tests in `test/integration/errors.contract.integration.spec.ts` (Supertest against real app): 400 field-level validation (en/ar message arrays), 400 unparseable body, 404 unknown route, 500 masked internal fault (no stack/engine text anywhere), unsupported locale ⇒ English without rejection; assert exact envelope fields per contracts/errors.md (US3-1…US3-6, SC-005)
- [X] T025 [P] [US3] Catalog-parity gate test in `test/unit/i18n-parity.spec.ts`: recursively walk `src/i18n/en/**/*.json` vs `src/i18n/ar/**/*.json` key sets; fail on any divergence (FR-017)

### Implementation for User Story 3

- [X] T026 [US3] Configure `nestjs-i18n` in `src/app.module.ts`: JSON catalogs, `HeaderResolver(['x-custom-lang','accept-language'])`, `fallbackLanguage:'en'`; author initial keys in `src/i18n/en/validation.json`, `src/i18n/en/errors.json` and Arabic mirrors `src/i18n/ar/validation.json`, `src/i18n/ar/errors.json` (FR-016, FR-018)
- [X] T027 [US3] Implement global `HttpExceptionFilter` in `src/common/filters/http-exception.filter.ts`: produce `{statusCode,message,error,timestamp,path}` for validation failures, business exceptions, NotFound, unparseable bodies, and unexpected faults (category labels `VALIDATION_ERROR`|`NOT_FOUND`|`INTERNAL_SERVER_ERROR`; generic localized message + server-side logging for faults; English fallback envelope if translation fails); register globally in `src/app.module.ts`
- [X] T028 [US3] Implement global `I18nValidationPipe` in `src/common/pipes/i18n-validation.pipe.ts`: wrap `ValidationPipe` so class-validator messages resolve to localized catalog keys per request locale; register globally in `src/app.module.ts` (constitution III, FR-020)
- [X] T029 [US3] Create development/test-only demo validating route with typed DTO in `src/modules/demo/demo.controller.ts` (mounted only when NODE_ENV ≠ production) to exercise validation paths in T024; exclude from production build entry

**Checkpoint**: Stories 1–3 independently functional; client-facing error contract locked before any consumers arrive.

---

## Phase 6: User Story 4 — Shared Ephemeral Cache & Distributed Lock Services (P3)

**Goal**: Reusable fail-fast cache primitives and pure try-lock distributed locking proven correct under real concurrency.

**Independent Test**: Exercise store/retrieve/expiry cycles and simulate many simultaneous contenders where exactly one wins; stop Redis → explicit failures, no fake success.

### Tests for User Story 4 (write FIRST, verify they FAIL)

- [X] T030 [P] [US4] Unit tests for pure lock/cache logic (holder-token generation uniqueness/format; TTL>0 boundary rejection mapping; acquire-result typing) in `test/unit/redis-logic.spec.ts` — no engine contact (constitution IV)
- [X] T031 [P] [US4] Real-Redis integration tests in `test/integration/redis-services.integration.spec.ts`: TTL expiry ⇒ absent read (US4-1); N concurrent increments ⇒ exact final count (US4-2); 10 simultaneous contenders ⇒ exactly 1 acquired, 9 immediate explicit failures (US4-3, SC-004); killed-holder lock reacquirable after TTL (US4-4); foreign/expired release fails and owner retains (US4-5); stopped Redis ⇒ operations reject explicitly, service alive, health flips `degraded` (US4-6, FR-015)

### Implementation for User Story 4

- [X] T032 [US4] Implement `CacheService` in `src/modules/redis/redis.service.ts`: `set/get/del/expire/incrementBy` per contracts/internal-services.md; reject zero/negative TTL at the boundary; throw `CacheStoreUnavailableError` on disconnection (never queue silently or crash)
- [X] T033 [US4] Implement `DistributedLockService` in `src/modules/redis/distributed-lock.service.ts`: acquire via `SET <name> <uuidToken> NX PX <ttlMs>` returning `{acquired, holderToken}` immediately; release via atomic Lua compare-and-delete keyed on holder token; no waiting/retry loops (clarified try-lock semantics)
- [X] T034 [US4] Export `CacheService` + `DistributedLockService` globally from `src/modules/redis/redis.module.ts` with shared `CacheStoreUnavailableError` type exported from `src/modules/redis/errors.ts`

**Checkpoint**: All four user stories independently functional; infrastructure layer complete.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Documentation, audits, and full-gate validation across all stories

- [X] T035 [P] Write README quickstart section: prerequisites, `docker compose up -d`, documented commands (`db:migrate`, `start:dev`, test scripts) enabling fresh-checkout-to-verified-service in < 15 minutes (SC-002, FR-002/FR-003 defaults)
- [X] T036 [P] Add `test:all` orchestration script and measure full-suite wall time in CI-like conditions; keep under 10 minutes (SC-006)
- [X] T037 Localization audit: scan `src/` for hardcoded user-facing strings; every client-visible message traces to a catalog key present in BOTH locales; record result (SC-007)
- [X] T038 Execute full manual validation of `specs/001-foundation-infrastructure/quickstart.md` scenarios A–D end-to-end and record outcomes
- [X] T039 Final constitutional gate pass before merge: `npm run typecheck`, `npm run lint`, `npm run test:all` all green including Testcontainer suites; i18n parity green; no new suppressions

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none — start immediately
- **Foundational (Phase 2)**: requires Phase 1 — BLOCKS all user stories
- **US1 (Phase 3)**: requires Foundational
- **US2 (Phase 4)**: requires Foundational; naturally follows US1 (spec notes its value lands once verified startup exists) but shares no code dependency
- **US3 (Phase 5)**: requires Foundational; independent of US1/US2/US4
- **US4 (Phase 6)**: requires Foundational (Redis connection provider); independent of US1–US3
- **Polish (Phase 7)**: requires all desired stories complete

### User Story Dependencies

- **US1**: Foundational only → independently testable
- **US2**: Foundational only → independently testable (uses US1's running app for convenience, not correctness)
- **US3**: Foundational only → independently testable (demo route is self-contained)
- **US4**: Foundational only → independently testable

### Within Each User Story

Tests (T0xx marked above) MUST be written first and confirmed FAILING before their implementation tasks (Red-Green-Refactor). Models/services precede controllers/endpoints; story completes at its Checkpoint before next priority begins.

### Parallel Opportunities

- Phase 1: T002, T003, T004 in parallel after T001
- Phase 2: T008 parallel to T006/T007
- Each story's test tasks ([P]) run together; stories themselves can proceed in parallel across developers once Foundational lands
- Phase 7: T035 + T036 parallel

---

## Parallel Example: User Story 1

```text
# Together (both failing-first):
Task: "T010 E2E startup-abort test in test/e2e/startup-validation.e2e.spec.ts"
Task: "T011 Health-contract tests in test/integration/health.integration.spec.ts"

# Then sequentially (shared files/types):
T012 → T013 → T014 → T015 → T016 → T017
```

## Parallel Example: Cross-Story (after Foundational)

```text
Developer A: Phase 3 (US1) — startup & health slice
Developer B: Phase 5 (US3) — error envelope slice
Developer C: Phase 6 (US4) — cache/locks slice
(US2 joins on A's completion; touches only prisma/ + test/integration)
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 Setup → 2. Phase 2 Foundational (CRITICAL — blocks everything)
3. Phase 3 US1 → **STOP and VALIDATE**: broken-config abort + three-state health + clean shutdown demonstrated
4. Deployable, observable skeleton achieved

### Incremental Delivery

1. Setup + Foundational → foundation ready
2. US1 → validate → **MVP**
3. US2 → persistence base provable (idempotency, recovery, transactions)
4. US3 → bilingual error contract locked pre-consumer
5. US4 → concurrency primitives proven against real Redis
6. Polish → audits, docs, full gates → merge-ready

### Notes

- Commit after each task or logical group
- Never proceed past a story checkpoint with failing tests
- Avoid cross-story file edits; app.module.ts touchpoints are sequenced (T009 → T014 → T026/T027/T028 → T016/T034) to prevent conflicts
