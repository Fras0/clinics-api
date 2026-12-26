---
description: "Task list for Clinic Hardening, Session Security & Multi-Copy Observability"
---

# Tasks: Clinic Hardening, Session Security & Multi-Copy Observability

**Input**: Design documents from `/specs/010-hardening-session-observability/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Test tasks are **mandatory** for this feature. Constitution IV (Test-First Development) is NON-NEGOTIABLE, and the plan names red-first unit specs plus Testcontainers integration suites. Write each listed spec so it fails, then implement until it passes. Jest unit tests (`npm test`) never mock PostgreSQL. Integration tests (`npm run test:integration`) use real `postgres:16`, real `redis:7`, and real `rustfs/rustfs:1.0.5`.

**Organization**: Tasks are grouped by user story so each can be implemented, tested, and demonstrated independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (US1–US9)
- Every task names the exact file it touches

## Path Conventions

Single-project NestJS monolith. Source in `src/`, tests in `test/unit/` and `test/integration/`. Business routes stay under `api/v1`. Health stays unversioned at `/health`, `/health/live`, and `/health/ready`. One migration adds `User.sessionsInvalidBefore`. Redis holds revocation keys and job locks and is not the system of record.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add Helmet and OpenTelemetry packages, create the new folders, and document the new env keys. The monolith, Prisma client, Redis client, and i18n catalogs already exist.

- [X] T001 Install `helmet` and the OpenTelemetry SDK plus OTLP trace/metric exporters as runtime dependencies in `package.json`. Do not add Grafana, Loki, Tempo, or any collector image to this repository
- [X] T002 [P] Create directories `src/common/access/`, `src/common/logging/`, `src/modules/audit/`, and `src/observability/` described in [plan.md](./plan.md)
- [X] T003 [P] Add `INSTANCE_ID`, `OTEL_EXPORTER_OTLP_ENDPOINT`, and `REDIS_PASSWORD` to `.env.example`, and document that production JWT secrets must be distinct, non-placeholder values, per [contracts/production-runtime.md](./contracts/production-runtime.md)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Env parsing for the new keys, confirmation that existing bilingual refusals are reused, and test bootstrap that can apply the upcoming migration. Every story depends on these.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T004 Write failing unit spec `test/unit/hardening-env.spec.ts` for the new and tightened keys in `src/config/env.schema.ts`. Identical `AUTH_JWT_SECRET` and `AUTH_JWT_RENEWAL_SECRET` fail in every environment. Production rejects the `.env.example` placeholder secrets, missing `REDIS_PASSWORD`, and `rustfsadmin`. When `API_DOCS_ENABLED` is unset, production defaults to false and development/test default to true. An explicit `true` or `false` wins. `INSTANCE_ID` and `OTEL_EXPORTER_OTLP_ENDPOINT` are optional
- [X] T005 Extend `src/config/env.schema.ts` and `src/config/configuration.ts` until T004 passes. Expose the new settings on `ApplicationConfiguration`. Keep the existing production storage-credential check
- [X] T006 [P] Confirm `src/i18n/en/errors.json` and `src/i18n/ar/errors.json` already contain `auth.access_invalid`, `auth.renewal_invalid`, `auth.forbidden`, `storage.upload_mismatch`, and `docs.unavailable` as listed in [contracts/i18n-keys.md](./contracts/i18n-keys.md). Add a bilingual key only if a later story cannot reuse one of these
- [X] T007 Update `test/setup/nest-app.ts` so integration boots can apply Prisma migrations, including the later `sessionsInvalidBefore` migration, before suites that load a live user

**Checkpoint**: New env keys parse, locales still cover the reused refusals, and tests can migrate. No session, PHI, or observability behaviour has changed yet

---

## Phase 3: User Story 1 - Sign-out ends the whole session (Priority: P1) 🎯 MVP

**Goal**: Sign-out revokes the presented access token and the whole session lineage. Renewal with that session's token fails. A second independent session of the same account still works.

**Independent Test**: Sign in, sign out, then try the old access credential and the old renewal credential; both must fail. A second independent session for the same account must still succeed.

### Tests for User Story 1 (write first, confirm they fail)

- [X] T008 [P] [US1] Write failing integration spec `test/integration/auth-signout-lineage.integration.spec.ts` against real Postgres and Redis, following [quickstart.md](./quickstart.md) and [contracts/auth-session-http.md](./contracts/auth-session-http.md). After sign-out, the presented access token is `401` `auth.access_invalid`. After a renewal, sign-out also rejects the earlier access token from that session. Renew with the old renewal token is `401` `auth.renewal_invalid`. Two sessions: sign out one, the other still works. After process restart, the revoked access and renewal credentials still fail. Sign-out with an already-invalid credential is `401`

### Implementation for User Story 1

- [X] T009 [US1] Add `revokeSession(sessionId)` to `src/modules/auth/session-registry.service.ts`. In one transaction, mark that session's `ACTIVE` and `ROTATED` `RenewalCredential` rows `REVOKED`. Do not touch another session of the same user
- [X] T010 [US1] Extend `src/modules/auth/revocation-registry.service.ts` with `revokeSessionId(sessionId, ttlSeconds)` and `isSessionRevoked(sessionId)` using Redis key `auth:revoked-session:{sessionId}` and TTL `AUTH_ACCESS_TTL_SECONDS`. Store failure throws the existing unavailable error
- [X] T011 [US1] Change `signOut` in `src/modules/auth/auth.service.ts` to keep the current `jti` blocklist, then call `revokeSession` and `revokeSessionId`. If either write fails, sign-out must not report success. Keep the existing `{ signedOut: true }` body
- [X] T012 [US1] Extend `src/common/guards/jwt-auth.guard.ts` to reject a verified access token when `isSessionRevoked(claims.sid)` is true, with the same generic `auth.access_invalid` result. Keep fail-closed behaviour when Redis cannot be read
- [X] T013 [US1] Change `renew` in `src/modules/auth/auth.service.ts` so a `REVOKED` renewal record or a revoked session returns `auth.renewal_invalid` and issues no new pair. Confirm T008 passes

**Checkpoint**: Logout ends renew and earlier access tokens from that session. Independently demonstrable

---

## Phase 4: User Story 2 - A suspended or missing account cannot keep a session (Priority: P1)

**Goal**: Every protected request and renew reloads the live account. Suspension ends every session. After reactivation, credentials issued before reactivation stay unusable. Non-HS256 tokens are refused.

**Independent Test**: Sign in, suspend the account, then call a protected capability and attempt renewal; both must fail. Reactivating the account must still refuse those old credentials. A still-active account with a valid session that was never suspended must continue to succeed.

### Tests for User Story 2 (write first, confirm they fail)

- [X] T014 [P] [US2] Write failing unit spec `test/unit/jwt-verify-options.spec.ts` for `src/modules/auth/token.service.ts`. Access and renewal verify accept HS256 and reject a token signed with another algorithm
- [X] T015 [P] [US2] Write failing integration spec `test/integration/auth-suspended-session.integration.spec.ts` against real Postgres, following [quickstart.md](./quickstart.md). Suspend the user in the database; the existing access token is `401` and renew is `401` `auth.renewal_invalid`. A missing user is `401`. A role change is `401`. Reactivate the user; old access and renewal credentials still fail. Suspend and reactivate with no request in between; old credentials still fail. Two sessions of a suspended user both fail. An unsuspended active session still works. Sign-in of a suspended account still fails generically

### Implementation for User Story 2

- [X] T016 [US2] Add `sessionsInvalidBefore` to `User` in `prisma/schema.prisma` and write migration `prisma/migrations/` that adds the non-null column defaulting existing rows to epoch, plus a trigger that sets `sessionsInvalidBefore = now()` whenever `User.status` changes, per [data-model.md](./data-model.md)
- [X] T017 [US2] Pin `algorithms: ['HS256']` in `verifyAccess` and `verifyRenewal` in `src/modules/auth/token.service.ts` until T014 passes
- [X] T018 [US2] Add `revokeAllSessionsForUser(userId)` to `src/modules/auth/session-registry.service.ts`, marking every `ACTIVE` and `ROTATED` renewal row of that user `REVOKED` in one transaction
- [X] T019 [US2] Extend `src/common/guards/jwt-auth.guard.ts` to load `id`, `role`, `status`, and `sessionsInvalidBefore` after revocation checks. Answer `401` `auth.access_invalid` when the user is missing, not `ACTIVE`, role-mismatched, or the token `iat` is earlier than `sessionsInvalidBefore`. When status is `SUSPENDED`, also call `revokeAllSessionsForUser`. If the user row cannot be read, fail closed
- [X] T020 [US2] Change `renew` in `src/modules/auth/auth.service.ts` to apply the same live-account, role, and `sessionsInvalidBefore` checks before issuing a new pair. A suspended or missing account cannot renew. Confirm T015 passes

**Checkpoint**: Suspended, missing, role-changed, reactivated, and non-HS256 sessions fail closed. Independently demonstrable

---

## Phase 5: User Story 3 - Doctors write clinical files and charts only for patients they treat (Priority: P1)

**Goal**: A doctor may upload, confirm, attach radiology, or create a diagram only for a patient with a non-cancelled appointment. Admin remains allowed. Receptionist upload/confirm stays clinic-appointment based. Untreated doctors get the existing not-found refusal.

**Independent Test**: Use two doctors and one patient who has a non-cancelled appointment with only the first doctor: the treating doctor succeeds at upload, confirm, attach, and chart create; the other doctor is refused and creates nothing; an administrator still succeeds.

### Tests for User Story 3 (write first, confirm they fail)

- [X] T021 [P] [US3] Write failing unit spec `test/unit/treating-doctor.spec.ts` for `isTreatingDoctor` in `src/common/access/treating-doctor.ts`. A non-cancelled appointment is true. Only cancelled appointments are false. No appointment is false. The helper has no Nest imports
- [X] T022 [P] [US3] Write failing integration spec `test/integration/doctor-write-scope.integration.spec.ts` against real stores, following [quickstart.md](./quickstart.md). Treating doctor succeeds at `POST /api/v1/storage/upload-permissions`, `POST /api/v1/storage/files/confirm`, `POST /api/v1/radiology-records`, and `POST /api/v1/diagnostic-diagrams`. Untreated doctor and cancelled-only doctor receive the existing storage not-found refusal and create no permission, confirmation, radiology row, or diagram. Admin still succeeds. Receptionist with a clinic appointment can still upload and confirm; without one they are refused. A patient is still refused

### Implementation for User Story 3

- [X] T023 [US3] Implement `isTreatingDoctor` in `src/common/access/treating-doctor.ts` until T021 passes. Query `Appointment` where `doctorId`, `patientId`, and `status <> CANCELLED`
- [X] T024 [US3] Use the helper from `src/modules/storage/storage.service.ts` so a doctor may request or confirm an upload only when treating the patient. Keep admin allowed and keep the receptionist clinic-appointment rule
- [X] T025 [P] [US3] Use the helper from `src/modules/radiology/radiology.service.ts` on attach. An untreated doctor is refused with the existing not-found style and stores no record
- [X] T026 [P] [US3] Use the helper from `src/modules/diagnostic-diagrams/diagnostic-diagrams.service.ts` on create. An untreated doctor is refused and stores no diagram
- [X] T027 [US3] Replace the private treating-doctor queries in `src/modules/medical-records/medical-records.service.ts`, `src/modules/radiology/radiology.service.ts`, and `src/modules/diagnostic-diagrams/diagnostic-diagrams.service.ts` with `src/common/access/treating-doctor.ts`. Confirm T022 passes and existing read suites still pass

**Checkpoint**: Untreated doctors cannot create new PHI objects. Independently demonstrable

---

## Phase 6: User Story 4 - Confirmed files must be the type they claim (Priority: P2)

**Goal**: Confirm and radiology attach inspect the first 16 stored bytes. A renamed text file declared as JPEG cannot be confirmed or attached. The API never buffers the full file.

**Independent Test**: Upload real JPEG bytes declared as JPEG and confirm success; upload text bytes declared as JPEG and confirm a localized mismatch with no successful confirmation or attachment.

### Tests for User Story 4 (write first, confirm they fail)

- [X] T028 [P] [US4] Write failing unit spec `test/unit/magic-bytes.spec.ts` for `matchesDeclaredType` in `src/modules/storage/magic-bytes.ts`. JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, and PDF `%PDF` match their declared types. A text prefix declared as `image/jpeg` fails. A prefix shorter than the signature fails. No Nest or Prisma imports
- [X] T029 [P] [US4] Write failing integration spec `test/integration/storage-magic-bytes.integration.spec.ts` against real RustFS, following [quickstart.md](./quickstart.md) and [research.md](./research.md) Decision 5. JPEG bytes declared as `image/jpeg` confirm. Text bytes declared as `image/jpeg` fail confirm with `storage.upload_mismatch`. Radiology attach of a mismatched file fails with the same key and stores no record. Matching type, size, and leading bytes still attach

### Implementation for User Story 4

- [X] T030 [US4] Implement `matchesDeclaredType` in `src/modules/storage/magic-bytes.ts` until T028 passes
- [X] T031 [US4] Add `readPrefix(key, byteCount)` to `src/modules/storage/object-storage.ts` and implement a ranged `GetObject` in `src/modules/storage/rustfs-object-storage.ts`. Missing object returns `undefined`. Do not download the full file
- [X] T032 [US4] After a successful head in `src/modules/storage/storage.service.ts` `confirm`, read 16 bytes and reject a signature mismatch with existing `storage.upload_mismatch`
- [X] T033 [US4] Repeat the leading-byte check in `src/modules/radiology/radiology.service.ts` attach. Confirm T029 passes

**Checkpoint**: Mismatched file bodies cannot be confirmed or attached. Independently demonstrable

---

## Phase 7: User Story 5 - Production starts only with safe settings (Priority: P2)

**Goal**: Production refuses placeholder or identical JWT secrets, defaults the catalog off, adds Helmet headers, runs the image as `node`, and requires a Redis password. Local development may keep the catalog on.

**Independent Test**: Start production with example secrets and confirm the system refuses to run; start with distinct non-example secrets and confirm it runs with the catalog off; request the catalog and receive the existing localized not-found result; confirm a local development start may still publish the catalog.

### Tests for User Story 5 (write first, confirm they fail)

- [X] T034 [P] [US5] Extend `test/unit/hardening-env.spec.ts` with failing checks that production boot with placeholder JWT secrets fails, identical secrets fail, and unset `API_DOCS_ENABLED` is false in production. Write failing integration spec `test/integration/production-defaults.integration.spec.ts` asserting catalog-off still returns `404` `docs.unavailable`

### Implementation for User Story 5

- [X] T035 [US5] Confirm T005 already enforces the JWT and docs-default rules in `src/config/env.schema.ts`. If any production case from T034 still fails, finish it there
- [X] T036 [US5] Apply `helmet` in `src/main.ts` and `test/setup/nest-app.ts`. When the catalog is on, disable Content-Security-Policy so Swagger UI can run; keep the other Helmet headers
- [X] T037 [P] [US5] Change `Dockerfile` so the runner stage uses `USER node`, copies production dependencies, and still runs `prisma generate`. Do not migrate or seed on boot
- [X] T038 [US5] Update `docker-compose.prod.yml` so `API_DOCS_ENABLED` defaults to false, Redis stays unpublished, Redis starts with `requirepass` from `REDIS_PASSWORD`, and `REDIS_URL` includes that password. Leave local `docker-compose.yml` as the store-only stack
- [X] T039 [US5] Confirm T034 passes and that a development start with unset `API_DOCS_ENABLED` still serves `/api/docs`

**Checkpoint**: Production refuses weak secrets, hides the catalog by default, and runs non-root with a Redis password. Independently demonstrable

---

## Phase 8: User Story 6 - Follow one request across several running copies (Priority: P2)

**Goal**: Every request gets an `X-Request-Id`, JSON logs carry that id, and operators get `/health/live` and `/health/ready` while `/health` stays for compatibility.

**Independent Test**: Send a request with a valid identifier and confirm it is echoed; send a request with no identifier and confirm one is generated; call the live probe while the process is up; call the ready probe while Postgres or Redis is unavailable and confirm the copy is not ready.

### Tests for User Story 6 (write first, confirm they fail)

- [X] T040 [P] [US6] Write failing unit spec `test/unit/request-id.spec.ts` for `resolveRequestId` in `src/common/logging/request-id.middleware.ts`. A 1–128 character value of letters, digits, hyphen, or underscore is reused. Missing, empty, too long, or illegal characters generate a UUID. No Nest imports
- [X] T041 [P] [US6] Write failing integration spec `test/integration/health-ready.integration.spec.ts` following [contracts/health-http.md](./contracts/health-http.md) and [contracts/observability.md](./contracts/observability.md). Responses include `X-Request-Id`. A valid incoming value is reused. `/health/live` returns `200` `{ "status": "ok" }` without dependency checks. `/health/ready` returns `200` when Postgres and Redis are up and `503` when either is down. `/health` still returns the combined report. All three probes stay public and are not refused for request limits

### Implementation for User Story 6

- [X] T042 [US6] Implement `resolveRequestId` and request-id middleware in `src/common/logging/request-id.middleware.ts` until T040 passes. Set the response header `X-Request-Id`
- [X] T043 [P] [US6] Implement the JSON stdout logger in `src/common/logging/json-logger.ts` with `time`, `level`, `service=clinics-api`, `instance`, and `env`. Never log passwords, raw tokens, clinical notes, diagnoses, prescription text, or file bytes
- [X] T044 [US6] Implement `src/common/logging/request-log.interceptor.ts` to write one completion line with `requestId`, `method`, `route`, `statusCode`, `durationMs`, and user/session/credential ids when known
- [X] T045 [US6] Wire the middleware, JSON logger, and interceptor from `src/configure-http-app.ts`, `src/main.ts`, and `src/app.module.ts`. Convert existing auth, guard, and rate-limit logs to the same JSON event shape
- [X] T046 [US6] Add `GET /health/live` and `GET /health/ready` to `src/modules/health/health.controller.ts` and `src/modules/health/health.service.ts`. Keep `GET /health` unchanged. Exclude `health`, `health/live`, and `health/ready` from the `api/v1` prefix in `src/configure-http-app.ts`
- [X] T047 [US6] Update `src/common/rate-limit/rate-limit.classify.ts` so `GET /health/live` and `GET /health/ready` are `skip`, and extend `test/unit/rate-limit-classify.spec.ts`. Point the `docker-compose.prod.yml` API healthcheck at `/health/ready`. Confirm T041 passes

**Checkpoint**: Request IDs, JSON logs, and split probes work. Independently demonstrable

---

## Phase 9: User Story 7 - Administrators review clinical access records, and old records expire (Priority: P3)

**Goal**: An administrator can page and filter `ClinicalAccessAudit`. Other roles are forbidden. The listing never returns clinical note text and does not insert a new audit row. A retention job deletes rows older than `CLINICAL_AUDIT_RETENTION_YEARS`.

**Independent Test**: Generate granted and refused clinical accesses, list them as an administrator with a filter, confirm a non-administrator is refused, confirm the listing contains no clinical note text, confirm the listing itself adds no new clinical-access audit entry, and confirm a retention run deletes only entries older than the configured period.

### Tests for User Story 7 (write first, confirm they fail)

- [X] T048 [P] [US7] Write failing integration spec `test/integration/clinical-audit-query.integration.spec.ts` against real Postgres, following [contracts/clinical-audit-http.md](./contracts/clinical-audit-http.md). Admin receives a paged newest-first list of granted and refused rows and can filter by patient, requester, resource, outcome, and time range. `pageSize` above 100 is rejected. Doctor, receptionist, and patient receive `403` `auth.forbidden`. The body never includes clinical note text. Listing success or refusal does not insert a `ClinicalAccessAudit` row. Retention deletes only rows older than the configured years

### Implementation for User Story 7

- [X] T049 [P] [US7] Create `src/modules/audit/dto/list-clinical-access-audits.query-dto.ts` with optional UUID filters, `resource`, `outcome`, `from`, `to`, and the shared pagination fields from `src/common/dto/pagination.query-dto.ts`
- [X] T050 [US7] Implement `src/modules/audit/clinical-audit-query.service.ts` to read `ClinicalAccessAudit` with AND filters, newest `occurredAt` first, and the standard `{ items, page, pageSize, total }` envelope. Do not join clinical note text. Do not write an audit row for the listing
- [X] T051 [US7] Implement `src/modules/audit/clinical-audit-query.controller.ts` as `GET /api/v1/admin/clinical-access-audits`, `ADMIN` only, and register the module from `src/app.module.ts`
- [X] T052 [US7] Implement `src/modules/audit/clinical-audit-retention.scheduler.ts` to delete rows whose `occurredAt` is older than `CLINICAL_AUDIT_RETENTION_YEARS`. Confirm T048 passes. Job locking arrives in User Story 8

**Checkpoint**: Admins can query audits and old rows expire. Independently demonstrable

---

## Phase 10: User Story 8 - Background jobs run on one copy at a time (Priority: P3)

**Goal**: The reminder scan and audit-retention job take Redis locks. A held lock or Redis outage skips the run. The unique `DUE_REMINDER` index remains the last defence.

**Independent Test**: Start two copies, trigger overlapping reminder scans, and confirm only one due-reminder record is created; then make Redis unavailable and confirm a copy skips the job instead of running it.

### Tests for User Story 8 (write first, confirm they fail)

- [X] T053 [P] [US8] Write failing integration spec `test/integration/job-locks.integration.spec.ts` against real Redis and Postgres. Two overlapping reminder scans still produce one `DUE_REMINDER` row. When the reminder or retention lock is held, the second copy skips and logs `event=job_skipped`. When Redis cannot lock, the copy skips and logs `event=job_lock_unavailable` and does not run unlocked

### Implementation for User Story 8

- [X] T054 [US8] Wrap `src/modules/follow-ups/follow-up-reminder.scheduler.ts` with `DistributedLockService.acquire('job:follow-up-reminders', { ttlMs: 240000 })`. Skip and log when the lock is held or Redis is unavailable. Release the lock after the run when still owned
- [X] T055 [US8] Wrap `src/modules/audit/clinical-audit-retention.scheduler.ts` with lock `job:clinical-audit-retention` and TTL 10 minutes, using the same skip rules. Confirm T053 passes

**Checkpoint**: Reminder and retention jobs run on one copy at a time. Independently demonstrable

---

## Phase 11: User Story 9 - Shared measurements and traces join the same request (Priority: P3)

**Goal**: When `OTEL_EXPORTER_OTLP_ENDPOINT` is set, traces and metrics export over OTLP and carry the request id. When it is unset, clinic requests still succeed.

**Independent Test**: Handle a request with tracing export configured, confirm a trace exists for that request, and confirm the trace carries the same request identifier returned to the caller. With export left unconfigured, clinic requests still succeed.

### Tests for User Story 9 (write first, confirm they fail)

- [X] T056 [P] [US9] Write failing integration spec `test/integration/otel-export.integration.spec.ts`. With no collector endpoint, `GET /health` and a protected call still succeed and still return `X-Request-Id`. With a collector endpoint configured against a local OTLP receiver or recorded exporter stub that does not mock Postgres, a handled request produces a trace carrying the same request id. HTTP, Prisma, Redis, and S3/RustFS calls appear on that trace when those dependencies are used

### Implementation for User Story 9

- [X] T057 [US9] Implement `src/observability/otel.ts` to start OpenTelemetry only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, instrument HTTP, Prisma, Redis, and S3/RustFS, and put `requestId` on the active span
- [X] T058 [US9] Call the optional OTEL bootstrap from `src/main.ts` before NestFactory. Confirm T056 passes. Do not add a collector, dashboard, log store, or trace store to this repository

**Checkpoint**: Optional traces join the same request id. Independently demonstrable

---

## Phase 12: Polish & Cross-Cutting Concerns

**Purpose**: Record the spec 004 sign-out change, keep i18n parity, and run the full gates.

- [X] T059 [P] Update `specs/004-rbac-token-revocation/spec.md` assumptions so sign-out ends the renewal lineage, matching [research.md](./research.md) Decision 1
- [X] T060 [P] Confirm `test/unit/i18n-parity.spec.ts` still passes for every reused or newly added key in `src/i18n/en` and `src/i18n/ar`
- [X] T061 Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run test:integration`. Existing suites that assumed any doctor may upload for any patient, or that sign-out leaves renewal alive, must be updated in `test/integration/`
- [X] T062 Run the session, suspension, doctor-write, magic-byte, production-default, health, audit, job-lock, and optional-trace checks in [quickstart.md](./quickstart.md)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories
- **User Stories (Phase 3+)**: All depend on Foundational phase completion
  - US1 can start immediately after Foundational
  - US2 can start after Foundational; it extends the same guard as US1, so finish US1 first if one person is working
  - US3 and US4 can start after Foundational; US4 attach cases are clearer after US3 write-scope exists
  - US5 can start after Foundational
  - US6 can start after Foundational
  - US7 can start after Foundational
  - US8 needs US7 for the retention scheduler, and the existing reminder scheduler
  - US9 needs US6 request IDs
- **Polish (Final Phase)**: Depends on all desired user stories being complete

### User Story Dependencies

- **User Story 1 (P1)**: After Foundational. No dependency on later stories
- **User Story 2 (P1)**: After Foundational. Touches the same guard and renew path as US1
- **User Story 3 (P1)**: After Foundational. Independent of US1/US2
- **User Story 4 (P2)**: After Foundational. Independent of session stories; attach tests need a confirmed radiology file
- **User Story 5 (P2)**: After Foundational. Independent of PHI stories
- **User Story 6 (P2)**: After Foundational. Independent of session stories
- **User Story 7 (P3)**: After Foundational. Independent of job locks
- **User Story 8 (P3)**: After US7, because retention locking wraps the US7 scheduler
- **User Story 9 (P3)**: After US6, because traces join `requestId`

### Within Each User Story

- Tests MUST be written and FAIL before implementation
- Pure helpers before services
- Services before guards, controllers, or bootstrap wiring
- Story complete before moving to the next dependent story

### Parallel Opportunities

- T002 and T003 can run together after T001
- T006 can run with T004
- T014 and T015 can start together
- T021 and T022 can start together
- T025 and T026 can run together after T023
- T028 and T029 can start together
- T037 can run with T036
- T040 and T041 can start together
- T043 can run with T042
- US3, US5, and US6 can proceed in parallel after Foundational if several people are working
- US1 then US2 should stay sequential on one machine because they share `jwt-auth.guard.ts` and `auth.service.ts`

---

## Parallel Example: User Story 1

```bash
Task: "Write failing integration spec test/integration/auth-signout-lineage.integration.spec.ts"
```

## Parallel Example: User Story 2

```bash
Task: "Write failing unit spec test/unit/jwt-verify-options.spec.ts"
Task: "Write failing integration spec test/integration/auth-suspended-session.integration.spec.ts"
```

## Parallel Example: User Story 3

```bash
Task: "Write failing unit spec test/unit/treating-doctor.spec.ts"
Task: "Write failing integration spec test/integration/doctor-write-scope.integration.spec.ts"
Task: "Use the helper from src/modules/radiology/radiology.service.ts on attach"
Task: "Use the helper from src/modules/diagnostic-diagrams/diagnostic-diagrams.service.ts on create"
```

## Parallel Example: User Story 6

```bash
Task: "Write failing unit spec test/unit/request-id.spec.ts"
Task: "Write failing integration spec test/integration/health-ready.integration.spec.ts"
Task: "Implement the JSON stdout logger in src/common/logging/json-logger.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational
3. Complete Phase 3: User Story 1
4. **STOP and VALIDATE**: Sign-out kills access and renew; a second session still works
5. Demo logout on a shared workstation before suspension, PHI, or observability work

### Incremental Delivery

1. Setup + Foundational → packages, env, locales, test migrate
2. US1 → sign-out ends the session → **MVP**
3. US2 → suspended and reactivated accounts cannot keep old credentials
4. US3 → doctors write PHI only for treated patients
5. US4 → confirmed files match JPEG/PNG/PDF bytes
6. US5 → production refuses weak secrets and defaults the catalog off
7. US6 → request IDs, JSON logs, live/ready probes
8. US7 → admin audit listing and retention
9. US8 → one copy runs each background job
10. US9 → optional OTLP traces join the request id
11. Polish → spec 004 note, i18n parity, full gates, and quickstart

### Parallel Team Strategy

After Foundational:

- Developer A: US1 then US2
- Developer B: US3 then US4
- Developer C: US5 then US6 then US9
- US7 then US8 after Foundational, on a fourth track if available

---

## Notes

- 62 tasks total: 3 setup, 4 foundational, 6 for US1, 7 for US2, 7 for US3, 6 for US4, 6 for US5, 8 for US6, 5 for US7, 3 for US8, 3 for US9, 4 polish
- 23 tasks are marked `[P]` as safely parallelizable
- Every task names an exact file path
- Verify each test fails before implementing against it
- Commit after each task or logical group
- Do not add a suspend API, lab-test attach/list/download, in-repo collectors, boot-time migrate/seed, or Redis as the source of truth for account status
