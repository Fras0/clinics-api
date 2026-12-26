---
description: "Task list for API Catalog, Request Limits & Production Deployment"
---

# Tasks: API Catalog, Request Limits & Production Deployment

**Input**: Design documents from `/specs/009-docs-throttling-docker/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Test tasks are **mandatory** for this feature. Constitution IV (Test-First Development) is NON-NEGOTIABLE, and the plan names red-first unit specs plus Testcontainers integration suites. Write each listed spec so it fails, then implement until it passes. Jest unit tests (`npm test`) never mock PostgreSQL. Integration tests (`npm run test:integration`) use real `postgres:16`, real `redis:7`, and real `rustfs/rustfs:1.0.5`. Do not add `@nestjs/throttler`.

**Organization**: Tasks are grouped by user story so each can be implemented, tested, and demonstrated independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (US1–US3)
- Every task names the exact file it touches

## Path Conventions

Single-project NestJS monolith. Source in `src/`, tests in `test/unit/` and `test/integration/`. Business routes stay under `api/v1`. The catalog is unversioned at `/api/docs`. Health stays at `/health`. No new table, enum, or migration. Redis holds sliding-window logs only and is not the system of record.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the Swagger dependency, plugin, folders, and example env keys. The monolith, Prisma client, Redis client, and i18n catalogs already exist.

- [X] T001 Install `@nestjs/swagger@^11.4.8` as a runtime dependency in `package.json`. Do not install `@nestjs/swagger` 12 and do not install `@nestjs/throttler`
- [X] T002 Enable the Nest CLI swagger plugin with `classValidatorShim: true` in `nest-cli.json`
- [X] T003 [P] Create directories `src/common/rate-limit/` and `src/openapi/` described in [plan.md](./plan.md)
- [X] T004 [P] Add `API_DOCS_ENABLED`, `RATE_LIMIT_ENABLED`, `RATE_LIMIT_CLINIC_MAX`, `RATE_LIMIT_CREDENTIAL_MAX`, `RATE_LIMIT_DOCS_MAX`, and `TRUST_PROXY` to `.env.example`, with the defaults in [data-model.md](./data-model.md)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Env parsing, locale keys, the 429 envelope, HTTP bootstrap shared by `main.ts` and tests, and the compiled i18n path. Every story depends on these.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T005 Write failing unit spec `test/unit/rate-limit-env.spec.ts` for the new keys in `src/config/env.schema.ts`. Defaults are docs on, limiting on, clinic 100, credential 5, catalog 300, trust proxy off. `true`/`false` strings parse to booleans. A non-boolean flag, a non-positive maximum, or a missing required existing key fails with the aggregate startup report. Production still rejects `rustfsadmin`
- [X] T006 Extend `src/config/env.schema.ts` and `src/config/configuration.ts` until T005 passes. Expose the six new settings on `ApplicationConfiguration`. Keep the existing production storage-credential check
- [X] T007 [P] Add `errors.rateLimit.exceeded`, `errors.rateLimit.unavailable`, and `errors.docs.unavailable` to `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`. English copy is in [contracts/i18n-keys.md](./contracts/i18n-keys.md). `rateLimit.exceeded` interpolates `{retryAfterSeconds}`. Arabic values are translations in the same style as the neighboring catalogs
- [X] T008 [P] Create `src/common/rate-limit/errors.ts` with `RateLimitExceededError` (429, `rateLimit.exceeded`, `RATE_LIMITED`, `details.retryAfterSeconds`), `RateLimitUnavailableError` (503, `rateLimit.unavailable`, `SERVICE_UNAVAILABLE`), and `DocsUnavailableError` (404, `docs.unavailable`, `NOT_FOUND`), following `src/modules/storage` error classes. Constructor text is for logs. The filter resolves `errors.${i18nKey}`
- [X] T009 Extend `src/common/filters/http-exception.filter.ts` so `RATE_LIMITED` is a known category, a 429 body keeps the Phase 0 envelope plus `details.retryAfterSeconds`, and the response sets `Retry-After` to that same integer. Remaining counts must not appear. Existing categories stay unchanged
- [X] T010 Point the i18n loader in `src/app.module.ts` at a catalog directory that exists for both `src/i18n` and compiled `dist/i18n`, so `node dist/main.js` can translate without copying `src/` into a slim image
- [X] T011 Create `src/configure-http-app.ts` that applies optional `trust proxy` when `TRUST_PROXY=true`, then `setGlobalPrefix('api/v1', { exclude: ['health'] })`. Catalog mount is added in US1. Call this helper from `src/main.ts` and from `test/setup/nest-app.ts`
- [X] T012 Update `test/setup/nest-app.ts` so ordinary integration boots set `RATE_LIMIT_ENABLED=false` unless the suite overrides it, and so the helper calls `configureHttpApp` from `src/configure-http-app.ts`

**Checkpoint**: New env keys, both locales, the 429 envelope, shared HTTP bootstrap, and the test default of limiting off. No catalog route and no limiter yet

---

## Phase 3: User Story 1 - Reading and trying the clinic API (Priority: P1) 🎯 MVP

**Goal**: An integrator opens `/api/docs`, sees every live operation, attaches a bearer credential, and tries a protected call. The catalog never grants access. A deployment can turn the catalog off. Catalog rate limits arrive in User Story 2.

**Independent Test**: Open the catalog on a running system, confirm every live operation is listed with its access rule and shapes, try one public operation and one protected operation with and without a valid session credential, and confirm the catalog never bypasses those access rules. Turn the catalog off and confirm `/api/docs` is gone while `/health` still works.

### Tests for User Story 1 (write first, confirm they fail)

- [X] T013 [P] [US1] Write failing integration spec `test/integration/api-docs.integration.spec.ts` against real stores, following the catalog section of [quickstart.md](./quickstart.md) and [contracts/catalog-http.md](./contracts/catalog-http.md). With docs enabled, `GET /api/docs` returns the UI and `GET /api/docs-json` includes `GET /health` and live `/api/v1` operations from auth, clinics, scheduling, appointments, medical records, prescriptions, follow-ups, storage, radiology, diagrams, and dashboards. Demo routes appear because `NODE_ENV=test`. Protected operations declare bearer security. Public auth and health operations do not. The path+method set equals the registered Nest routes. `GET /api/v1/auth/me` without a credential returns `401`. With a valid credential it returns the current session. A wrong-role protected call still returns `403`. The document contains no JWT secret, storage key, or database URL. With `API_DOCS_ENABLED=false`, `/api/docs`, `/api/docs-json`, and `/api/docs-yaml` return `404` and `docs.unavailable`, and `GET /health` still works

### Implementation for User Story 1

- [X] T014 [P] [US1] Create `src/openapi/error-envelope.dto.ts` describing the standard error body, including optional `details.retryAfterSeconds` and category `RATE_LIMITED`, for the OpenAPI document
- [X] T015 [US1] Add `@ApiBearerAuth()` and operation summaries to every protected controller listed in `src/modules/**/*.controller.ts`, and mark `@Public()` routes as unauthenticated. Cover `src/modules/health/health.controller.ts`, `src/modules/auth/auth.controller.ts`, clinics, scheduling, appointments, medical records, prescriptions, follow-ups, storage, radiology, diagnostic diagrams, dashboards, and demo controllers. Keep existing guards and DTOs unchanged
- [X] T016 [US1] Extend `src/configure-http-app.ts` to mount `SwaggerModule.setup('api/docs', ...)` when `API_DOCS_ENABLED=true`, with bearer auth and `persistAuthorization`, per [contracts/internal-services.md](./contracts/internal-services.md) and [research.md](./research.md) Decision 1. When docs are disabled, answer `/api/docs`, `/api/docs-json`, `/api/docs-yaml`, and `/api/docs/*` with `DocsUnavailableError`. Do not put the catalog under `/api/v1`
- [X] T017 [US1] Document `Accept-Language` / `x-custom-lang` and the error envelope on the OpenAPI document built in `src/configure-http-app.ts`, using `src/openapi/error-envelope.dto.ts`. Confirm T013 passes

**Checkpoint**: An integrator can browse and try the live API. The catalog can be turned off. Catalog request limits are not required yet. Independently demonstrable

---

## Phase 4: User Story 2 - Stopping a client that calls too often (Priority: P1)

**Goal**: Each client is limited on a rolling 60-second span: 100 clinic operations, 5 credential attempts, and 300 catalog requests. Health is exempt. A refusal is a localized 429 with a wait in seconds and a security log line. If Redis cannot count, credential routes fail closed and other routes continue.

**Independent Test**: Send requests from one client up to each limit, confirm the next request is refused with a localized too-many-requests message and a wait, confirm a second client is unaffected, confirm the health probe still answers, confirm a burst across a clock-minute boundary still cannot exceed the limit, and confirm requests succeed again after the stated wait. Catalog-bucket cases need the User Story 1 catalog mount.

### Tests for User Story 2 (write first, confirm they fail)

- [X] T018 [P] [US2] Write failing unit spec `test/unit/rate-limit-classify.spec.ts` for `classifyRequest` in `src/common/rate-limit/rate-limit.classify.ts`. `GET /health` is `skip`. `/api/docs`, `/api/docs-json`, `/api/docs-yaml`, and `/api/docs/swagger-ui.css` are `catalog`. `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, and `POST /api/v1/auth/renew` are `credential`. `POST /api/v1/auth/signout`, `GET /api/v1/auth/me`, and `GET /api/v1/clinics` are `clinic`. Query strings are ignored. No Nest or Prisma imports
- [X] T019 [P] [US2] Write failing unit spec `test/unit/client-address.spec.ts` for `normalizeClientAddress` in `src/common/rate-limit/client-address.ts`. `:ffff:127.0.0.1` becomes `127.0.0.1`. A plain IPv4 or IPv6 address is unchanged. Empty input becomes `unknown`. The helper does not read headers
- [X] T020 [P] [US2] Write failing integration spec `test/integration/rate-limit.integration.spec.ts` against real Redis, following the request-limit section of [quickstart.md](./quickstart.md) and [contracts/rate-limit-http.md](./contracts/rate-limit-http.md). Enable limiting and set low maxima. The Nth clinic request succeeds and the next returns `429`, `RATE_LIMITED`, a localized message, `details.retryAfterSeconds >= 1`, and matching `Retry-After`. Five credential attempts are judged on their own merits; the sixth returns `429` and does not reveal whether the password was wrong. Catalog browsing uses the catalog maximum and does not consume the clinic maximum. Exhausting the clinic maximum does not by itself block catalog browsing. `GET /health` is never refused for limiting and does not consume an allowance. A second client address is unaffected. A full allowance used at the end of a clock minute still blocks a request at the start of the next minute. After waiting `retryAfterSeconds`, the next request of that kind succeeds if it is again within the limit. `Accept-Language: ar` returns the Arabic 429 message. With Redis stopped, login returns `503` and `rateLimit.unavailable`; a clinic read, catalog browse, and `GET /health` still succeed. Each 429 writes a log line naming client, bucket, and time. With `TRUST_PROXY=false`, a forged `X-Forwarded-For` does not change the client identity

### Implementation for User Story 2

- [X] T021 [P] [US2] Implement `classifyRequest` in `src/common/rate-limit/rate-limit.classify.ts` until T018 passes. Pure function. Exact match for credential routes. Prefix match for catalog routes
- [X] T022 [P] [US2] Implement `normalizeClientAddress` in `src/common/rate-limit/client-address.ts` until T019 passes. Pure function. No header parsing
- [X] T023 [US2] Implement `RateLimitService.consume` and `consumeCredentialAttempt` in `src/common/rate-limit/rate-limit.service.ts` using one Lua sliding-window script on the existing `REDIS_CLIENT`. Keys and rules are in [data-model.md](./data-model.md). A refused request is not recorded. `retryAfterSeconds` is at least 1. Credential attempts must pass both clinic and credential buckets and, if both refuse, return the longer wait. Redis failure throws the existing `CacheStoreUnavailableError`
- [X] T024 [US2] Implement `src/common/rate-limit/rate-limit.middleware.ts`. When `RATE_LIMIT_ENABLED=false`, call `next()`. Otherwise classify the request, normalize `req.ip`, consume the matching bucket or buckets, and on refusal throw the errors from `src/common/rate-limit/errors.ts`. Credential Redis failure throws `RateLimitUnavailableError`. Clinic or catalog Redis failure calls `next()`. Each 429 logs `rate-limit exceeded client=<addr> bucket=<clinic|credential|catalog>`
- [X] T025 [US2] Register `RateLimitMiddleware` for all routes in `src/app.module.ts` so Nest routes and Swagger assets are both counted. Keep JWT and roles guards after the limiter. Confirm T020 passes

**Checkpoint**: Limits, waits, health exemption, bilingual 429s, and the Redis-outage split work. Independently demonstrable once the catalog exists for catalog-bucket cases

---

## Phase 5: User Story 3 - Starting the clinic system as one production package (Priority: P2)

**Goal**: An operator starts the API with PostgreSQL, Redis, and RustFS as one production package. Secrets come from the environment. Data survives a restart. The API waits for healthy stores. Schema changes stay an explicit command. Production does not publish the RustFS console. An upload-and-download round trip works against the packaged store.

**Independent Test**: Start the production package with valid production settings, confirm the API becomes ready only after its stores are ready, confirm a restart keeps clinic data and files, confirm production refuses default file-store credentials, confirm port `9001` is closed, and complete one authorized upload-and-download round trip.

### Tests for User Story 3 (write first, confirm they fail)

- [X] T026 [P] [US3] Write failing e2e or scripted smoke covering [contracts/production-compose.md](./contracts/production-compose.md) in `test/e2e/production-compose.e2e.spec.ts`. The smoke builds `docker-compose.prod.yml`, waits for `GET /health`, confirms `/api/docs` is served, confirms host port `9001` is closed, completes one presigned upload and download against the published RustFS `9000` address, restarts without deleting volumes, and confirms a stored clinic row and the stored file remain. Production env must not use `rustfsadmin`. The API container must not migrate or seed on boot. Skip only when Docker Compose is unavailable, and record that skip

### Implementation for User Story 3

- [X] T027 [US3] Write multi-stage `Dockerfile` on `node:24-alpine`: install, `prisma generate`, `nest build`, then a production runner with production `node_modules`, `dist/`, `prisma/`, and the Prisma CLI. The process command is `node dist/main.js`. Do not migrate or seed in the entrypoint. Do not copy `.env`
- [X] T028 [P] [US3] Extend `.dockerignore` so the image context excludes `node_modules`, `dist`, `coverage`, `.env`, and test output, while keeping `prisma/`, `src/`, and package manifests
- [X] T029 [US3] Write `docker-compose.prod.yml` with `api`, `postgres:16`, `redis:7`, and `rustfs/rustfs:1.0.5`. Named volumes, health checks, `api` `depends_on` healthy stores, `STORAGE_ENDPOINT=http://rustfs:9000`, `STORAGE_PUBLIC_ENDPOINT` from the environment, publish the API port and RustFS `9000` only. Do not publish Postgres, Redis, or RustFS `9001`. Do not change the local role of `docker-compose.yml`
- [X] T030 [US3] Confirm the production image from `Dockerfile` can run `npx prisma migrate deploy` inside the `api` service in `docker-compose.prod.yml` after Compose is up, and that `GET /health` succeeds only after migrate. Confirm T026 passes

**Checkpoint**: The production package starts, migrates only by explicit command, hides the file-store console, and completes the upload/download smoke. Independently demonstrable

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Docs, parity, and the full quickstart path after the three stories work.

- [X] T031 [P] Update `README.md` with `/api/docs`, the new env keys, local `docker compose up -d`, and the production commands in [contracts/production-compose.md](./contracts/production-compose.md)
- [X] T032 [P] Confirm `test/unit/i18n-parity.spec.ts` passes for `rateLimit.exceeded`, `rateLimit.unavailable`, and `docs.unavailable` in `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`
- [X] T033 Run the `package.json` scripts `npm test`, `npm run test:integration`, `npm run typecheck`, and `npm run lint`. Ordinary integration suites must still pass with `RATE_LIMIT_ENABLED=false` from `test/setup/nest-app.ts`
- [X] T034 Run the catalog, rate-limit, and production-package checks in [quickstart.md](./quickstart.md), including local `docker compose up -d` still publishing RustFS `9001`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories
- **User Stories (Phase 3+)**: All depend on Foundational phase completion
  - US1 can start immediately after Foundational
  - US2 clinic and credential limits can start after Foundational; catalog-bucket cases need US1
  - US3 needs US1 and US2 because FR-024 requires the production API to include the catalog and the limits
- **Polish (Final Phase)**: Depends on all three user stories being complete

### User Story Dependencies

- **User Story 1 (P1)**: After Foundational. No dependency on US2 or US3
- **User Story 2 (P1)**: After Foundational. Clinic and credential limits do not need the catalog. Catalog-bucket assertions need US1
- **User Story 3 (P2)**: After US1 and US2. The production package must run the catalog and the limiter

### Within Each User Story

- Tests MUST be written and FAIL before implementation
- Pure helpers before services
- Services before middleware or bootstrap wiring
- Story complete before moving to the next dependent story

### Parallel Opportunities

- T003 and T004 can run together after T001
- T007 and T008 can run together after T005
- T018, T019, and T020 can start together after Foundational; T020 catalog cases wait for T016
- T027 and T028 can run together
- US1 and the clinic/credential half of US2 can proceed in parallel after Foundational if two people are working

---

## Parallel Example: User Story 1

```bash
Task: "Write failing integration spec test/integration/api-docs.integration.spec.ts"
Task: "Create src/openapi/error-envelope.dto.ts"
```

## Parallel Example: User Story 2

```bash
Task: "Write failing unit spec test/unit/rate-limit-classify.spec.ts"
Task: "Write failing unit spec test/unit/client-address.spec.ts"
Task: "Write failing integration spec test/integration/rate-limit.integration.spec.ts"
Task: "Implement src/common/rate-limit/rate-limit.classify.ts"
Task: "Implement src/common/rate-limit/client-address.ts"
```

## Parallel Example: User Story 3

```bash
Task: "Write failing smoke test/e2e/production-compose.e2e.spec.ts"
Task: "Extend .dockerignore"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational
3. Complete Phase 3: User Story 1
4. **STOP and VALIDATE**: Catalog completeness, bearer try-it, and docs-off against a running app
5. Demo `/api/docs` before request limits or the production package exist

### Incremental Delivery

1. Setup + Foundational → env, locales, 429 envelope, shared bootstrap
2. US1 → integrators can browse and try the API → **MVP**
3. US2 → clients are limited, health stays reachable, credential counting fails closed
4. US3 → operators can start the production package and complete the storage smoke
5. Polish → README, i18n parity, full gates, and quickstart

### Parallel Team Strategy

After Foundational:

- Developer A: User Story 1
- Developer B: User Story 2 clinic and credential limits, then catalog-bucket cases after US1
- User Story 3 starts only after US1 and US2

---

## Notes

- 34 tasks total: 4 setup, 8 foundational, 5 for US1, 8 for US2, 5 for US3, 4 polish
- 15 tasks are marked `[P]` as safely parallelizable
- Every task names an exact file path
- Verify each test fails before implementing against it
- Commit after each task or logical group
- Do not add a Prisma migration, a rate-limit table, `@nestjs/throttler`, boot-time migrate/seed, or a published production RustFS console port
