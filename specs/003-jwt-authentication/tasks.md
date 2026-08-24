# Tasks: Registration & Sign-In With Renewal Credentials

**Input**: Design documents from `/specs/003-jwt-authentication/`

**Prerequisites**: plan.md ✅ | spec.md ✅ | research.md ✅ | data-model.md ✅ | contracts/ ✅ | quickstart.md ✅

**Tests**: INCLUDED — Constitution principle IV (Test-First Development) is NON-NEGOTIABLE; every user story phase below starts with RED test tasks that must fail before their implementation counterparts are written.

**Organization**: Tasks are grouped by user story so each story can be implemented, tested, and delivered independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Owning user story from spec.md (US1 = patient self-registration, US2 = credential sign-in, US3 = silent renewal with rotation/replay defense)
- Every description names exact file path(s)

## Path Conventions

Single-project layout at repository root (per plan.md): `prisma/`, `src/`, `test/unit|integration`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: New dependency, validated configuration surface, and documentation

- [X] T001 [P] Install `@nestjs/jwt` (^11) as a dependency in package.json
- [X] T002 Extend Zod env schema with `AUTH_JWT_SECRET` and `AUTH_JWT_RENEWAL_SECRET` (required strings, min length 32) plus optional `AUTH_ACCESS_TTL_SECONDS` and `AUTH_RENEWAL_TTL_SECONDS` (coerced positive integers, defaults 900 / 604800) in src/config/env.schema.ts
- [X] T003 Add matching readonly fields (`authJwtSecret`, `authJwtRenewalSecret`, `authAccessTtlSeconds`, `authRenewalTtlSeconds`) to `ApplicationConfiguration` and `buildConfiguration` in src/config/configuration.ts (depends on T002)
- [X] T004 [P] Document the four new `AUTH_*` variables (32+ char secrets, distinct values, TTL defaults) in .env.example

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, localized message keys, and the two shared services (credential proofs + lineage registry) that ALL user stories depend on

**⚠ CRITICAL**: No user story work can begin until this phase is complete

- [X] T005 Model `enum CredentialStatus {ACTIVE, ROTATED, REVOKED}`, `AuthSession` (id PK, userId FK → User, createdAt) and `RenewalCredential` (id PK = jti, sessionId FK, userId FK, unique `tokenDigest`, status, issuedAt, indexed expiresAt, consumedAt?, supersededById self-FK) exactly per data-model.md in prisma/schema.prisma
- [X] T006 Author migration `init_auth_sessions` (run `npm run db:migrate:dev`) and commit the generated SQL under prisma/migrations/ (depends on T005)
- [X] T007 [P] Add English keys under new `auth` namespace — `invalid_credentials`, `renewal_invalid`, `access_invalid`, and log-only `replay_detected` — with texts from contracts/i18n-keys.md in src/i18n/en/errors.json
- [X] T008 [P] Add Arabic translations for the same four `auth.*` keys (texts from contracts/i18n-keys.md) in src/i18n/ar/errors.json (parity enforced by existing test/unit/i18n-parity.spec.ts)
- [X] T009 [P] Add English validation keys `validation.fullName.required`, `validation.phone.required`, `validation.password.required`, `validation.password.minLength`, `validation.renewalToken.required` (texts from contracts/i18n-keys.md) in src/i18n/en/validation.json
- [X] T010 [P] Add Arabic translations for the same five validation keys in src/i18n/ar/validation.json
- [X] T011 [P] Create the `@Public()` route marker decorator (SetMetadata-based, metadata key exported as constant) in src/common/decorators/public.decorator.ts
- [X] T012 [P] Write FAILING unit specs for `TokenService` (RED before T014): sign→verify round-trips preserve sub/role/sid/jti claims; `exp − iat` equals configured TTL; tampered signature, wrong-type secret, missing `typ:'renewal'`, and expired proofs all throw `TokenInvalidError`; `digest()` returns lowercase sha256 hex — in test/unit/auth-token.spec.ts
- [X] T013 [P] Write FAILING unit specs for `SessionRegistryService` against a stubbed `Prisma.TransactionClient` (RED before T015): `openSession` creates AuthSession + ACTIVE record in ONE `$transaction`; `findActiveByDigest` returns record/null; `rotate` maps affected-rows 1 → 'ROTATED' (inserts superseding ACTIVE record, sets consumedAt/supersededById) and affected-rows 0 → 'REPLAY' plus lineage-wide REVOKED update — in test/unit/auth-session-registry.spec.ts
- [X] T014 Implement `TokenService` per contracts/internal-services.md (HS256 via `@nestjs/jwt`; distinct secrets for access vs renewal; explicit claim interfaces; `typ:'renewal'` check; sha256 `digest()`) in src/modules/auth/token.service.ts (GREEN gate: T012 passes)
- [X] T015 Implement `SessionRegistryService` per contracts/internal-services.md — `openSession`, `findActiveByDigest`, and atomic `rotate` using the conditional `UPDATE ... WHERE status='ACTIVE'` inside `$transaction` with the replay path revoking every lineage record — in src/modules/auth/session-registry.service.ts (GREEN gate: T013 passes; depends on T005, T014)
- [X] T016 Implement `JwtAuthGuard`: rejects missing/malformed/expired/tampered Bearer access credentials with `UnauthorizedException` carrying `{ error: 'AUTHENTICATION_ERROR', messageKey: 'auth.access_invalid' }`; attaches verified `{ userId, role, sessionId }` to `request.authContext`; honors `@Public()` — in src/common/guards/jwt-auth.guard.ts (depends on T011, T014)
- [X] T017 Register `JwtAuthGuard` as global `APP_GUARD` in src/app.module.ts and mark existing open routes `@Public()` in src/modules/health/health.controller.ts and src/modules/demo/demo.controller.ts so current behavior is unchanged (depends on T016)

**Checkpoint**: Foundation ready — migration applies cleanly; guard active with legacy routes whitelisted; both shared services green against their RED specs.

---

## Phase 3: User Story 1 — Self-service patient registration (Priority: P1)

**Goal**: A visitor creates a PATIENT account with email/compliant password/full name/phone and immediately holds a usable session credential pair; duplicates are rejected with a localized message disclosing nothing; violations return localized field-level errors and persist nothing.

**Independent Test**: On an empty system, `POST /api/v1/auth/register` with a fresh email → 201 `{user:{role:'PATIENT'}, tokens:{accessToken, renewalToken}}`; repeating it → 409 envelope with `users.email_taken` text (EN and AR variants); sending malformed email + short password + empty name → 400 with an array covering every violation and zero rows persisted.

### Tests for User Story 1 (write FIRST, ensure RED)

- [X] T018 [P] [US1] Failing Supertest integration specs against Testcontainers PostgreSQL: fresh registration 201 shape (role PATIENT, both tokens present), duplicate registration 409 `error:'CONFLICT'` with identical localized body regardless of case variant of the email, multi-violation 400 `error:'VALIDATION_ERROR'` listing field messages (EN + `x-custom-lang: ar` Arabic), and no `User` row created after any 400/409 — in test/integration/auth-registration-signin.integration.spec.ts

### Implementation for User Story 1

- [X] T019 [US1] Create `RegisterDto` with class-validator constraints keyed to i18n messages (`validation.email.invalid`, `validation.password.required`/`minLength` 8, `validation.fullName.required`, `validation.phone.required`) in src/modules/auth/dto/register.dto.ts
- [X] T020 [US1] Create typed domain errors `AccountExistsError` (i18nKey `users.email_taken`, mapped 409 CONFLICT) plus the shared `AuthDomainError` base per contracts/internal-services.md in src/modules/auth/errors.ts
- [X] T021 [US1] Implement `AuthService.register(input)`: force role PATIENT through `UsersService.provisionAccount` (reuse, do not duplicate policy checks), canonicalize email, `openSession` + sign access/renewal pair with the same `sid`, map P2002 → `AccountExistsError`, return `{user, tokens}` per contracts/internal-services.md in src/modules/auth/auth.service.ts (depends on T015, T019, T020)
- [X] T022 [US1] Create `AuthController` exposing `POST /auth/register` marked `@Public()` returning 201 `{user, tokens}`, and `AuthModule` providing/exporting `AuthService`, `TokenService`, `SessionRegistryService` (importing `UsersModule`, `PrismaModule`, `ConfigurationModule`), registered in src/app.module.ts — in src/modules/auth/auth.controller.ts, src/modules/auth/auth.module.ts (GREEN gate: T018 passes; depends on T021)

**Checkpoint**: User Story 1 independently functional — registration suite green; a fresh patient can register and hold working credentials (verifiable by decoding the access proof).

---

## Phase 4: User Story 2 — Credential sign-in (Priority: P1)

**Goal**: Registered users sign in with email+password and receive a paired credential set; failures are one generic localized response for unknown-email / wrong-password / suspended accounts with no content or timing signals; access credentials protect routes (FR-009 proven via `/auth/me`).

**Independent Test**: Valid login → 200 pair; unknown-email and wrong-password responses are byte-identical 401 envelopes (and Arabic under `x-custom-lang: ar`); a SUSPENDED seeded account gets the same body; `GET /api/v1/auth/me` returns claims with a valid Bearer token and localized 401 without one.

### Tests for User Story 2 (write FIRST, ensure RED)

- [X] T023 [P] [US2] Write FAILING unit specs for the failure-parity logic (RED before T027): unknown-email performs one bcrypt comparison against the constant dummy hash (spy asserts compare invoked), wrong-password compares against the real hash, deactivated account skips nothing, all three produce the SAME `InvalidCredentialsError` instance type with cause recorded only via Logger — in test/unit/auth-rules.spec.ts
- [X] T024 [P] [US2] Write FAILING Supertest integration specs: successful login 200 with fresh pair; unknown-email vs wrong-password vs suspended-account 401 envelopes strictly deep-equal (status, body, headers content-type); Arabic login-failure message under `x-custom-lang: ar`; `GET /auth/me` 200 `{id,email,role,sessionId}` with valid token, 401 `auth.access_invalid` envelope with missing/garbage/tampered token — appended to test/integration/auth-registration-signin.integration.spec.ts

### Implementation for User Story 2

- [X] T025 [US2] Create `LoginDto` (email + password constraints keyed like registration) in src/modules/auth/dto/login.dto.ts
- [X] T026 [US2] Extend src/modules/auth/errors.ts with `InvalidCredentialsError` (key `auth.invalid_credentials`) and `InvalidAccessTokenError` (key `auth.access_invalid`) per contracts/internal-services.md
- [X] T027 [US2] Implement `AuthService.login(email, password)`: canonicalize email → lookup → ALWAYS exactly one bcrypt compare (real `passwordHash` or the module-level constant `DUMMY_BCRYPT_HASH`, bcrypt cost 12) → status ACTIVE check → single `InvalidCredentialsError` for every failure cause with per-cause reason emitted ONLY to structured logs (FR-011) — plus `AuthService.me(userId)` resolving identity from the database in src/modules/auth/auth.service.ts (depends on T026, T025)
- [X] T028 [US2] Add `POST /auth/login` (`@Public()`, 200 `{user, tokens}`) and `GET /auth/me` (guarded by default, 200 identity claims) to src/modules/auth/auth.controller.ts (GREEN gate: T023 + T024 pass; depends on T027)

**Checkpoint**: User Stories 1 AND 2 independently green — sign-in parity suite proves SC-003; protected-route suite proves FR-009 enforcement.

---

## Phase 5: User Story 3 — Silent session renewal with rotation (Priority: P2)

**Goal**: Clients exchange a valid unused renewal credential once for a fresh pair; any later use of a rotated-away credential fails AND permanently terminates the whole session lineage (no grace window); tampered/expired/unknown proofs get one generic "sign in again" failure.

**Independent Test**: Sign in → renew (fresh pair returned, presented record unusable) → replay the original renewal token (generic 401) → the replacement from the earlier renewal is ALSO dead (lineage revoked) while a brand-new sign-in works normally; tampered and expired tokens return the same generic envelope.

### Tests for User Story 3 (write FIRST, ensure RED)

- [X] T029 [P] [US3] Write FAILING Supertest integration specs against Testcontainers PostgreSQL (RED before T032) driving the full lifecycle: renew with unused token → 200 new pair whose `sid` equals the original lineage; immediate re-present of the consumed token → 401 generic `auth.renewal_invalid`; subsequent renew with the replacement token → 401 too (whole lineage revoked); fresh sign-in after revocation succeeds; tampered token and an expired token (short `AUTH_RENEWAL_TTL_SECONDS` env in the test container) produce byte-identical generic 401s; server-side warn log records replay detection with lineage id (FR-011) — in test/integration/auth-renewal-replay.integration.spec.ts

### Implementation for User Story 3

- [X] T030 [US3] Create `RenewDto` (non-empty `renewalToken` keyed to `validation.renewalToken.required`) in src/modules/auth/dto/renew.dto.ts
- [X] T031 [US3] Extend src/modules/auth/errors.ts with `InvalidRenewalError` (key `auth.renewal_invalid`, mapped 401 AUTHENTICATION_ERROR)
- [X] T032 [US3] Implement `AuthService.renew(rawToken)`: `verifyRenewal` → `digest` lookup → `rotate` returning 'ROTATED' (sign replacement pair with SAME `sid`, new jtis) or 'REPLAY' (structured warn log with sid/userId, throw `InvalidRenewalError`) — one generic failure body for every rejection cause per contracts/auth-http-api.md in src/modules/auth/auth.service.ts (depends on T031, T030, T015)
- [X] T033 [US3] Add `POST /auth/renew` (`@Public()`, 200 fresh pair | generic 401) to src/modules/auth/auth.controller.ts (GREEN gate: T029 passes; depends on T032)

**Checkpoint**: All three user stories functional — rotation, replay-lineage revocation, and generic renewal failures verified end-to-end.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Full quality-gate verification across all stories

- [X] T034 Run ALL constitutional quality gates: `npm run typecheck` (strict, zero errors), `npm run lint` (no new suppressions), `npm run test` (unit incl. i18n parity over new keys), `npm run test:integration` (Testcontainers suites), `npm run test:e2e` — all green
- [ ] T035 Execute quickstart.md scenarios 1–8 verbatim against `npm run start:dev` and confirm every expected outcome (registration, duplicate, validation, login parity EN/AR, protected route, rotation, replay lineage death)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies — start immediately (T003 after T002; rest parallel)
- **Foundational (Phase 2)**: depends on Setup — BLOCKS all user stories (T006 after T005; T012/T013 before T014/T015; T016 after T014+T011; T017 last)
- **User Stories (Phases 3–5)**: all depend only on Phase 2 completion; recommended order P1 → P1 → P2 (US2's login reuses US1's module/controller scaffolding, so build sequentially even though US3 could start in parallel with US2 given capacity)
- **Polish (Phase 6)**: depends on all user stories being complete

### User Story Dependencies

- **US1 (registration)**: needs Foundational only. Delivers the auth module scaffold (controller/module) reused by US2/US3 endpoint tasks.
- **US2 (sign-in)**: needs US1's `AuthController`/module wiring in place (T022) for its endpoint additions; its own logic is otherwise independent.
- **US3 (renewal)**: needs US1 scaffolding likewise; exercises only Foundational registry primitives plus its own orchestration.

### Within Each User Story

- RED tests first (must fail) → DTO/errors → service logic → controller wiring → GREEN checkpoint
- Registration/login issuance depends on Foundational `TokenService` + `SessionRegistryService.openSession`
- Renewal depends on Foundational `rotate`/`findActiveByDigest`

### Parallel Opportunities

- Phase 1: T001, T002, T004 together (T003 follows T002)
- Phase 2: T007–T011 all parallel; T012 ∥ T013; T014 ∥ T015 after their RED specs
- Within stories: test tasks marked [P] run together; DTO and errors tasks are [P]-eligible across different files
- Cross-story: with staff, US3 integration work can proceed alongside US2 once US1 scaffolding exists (different spec files, shared services already merged)

---

## Parallel Example: Foundational Phase

```text
# Launch together (disjoint files):
Task: "English error keys in src/i18n/en/errors.json"            (T007)
Task: "Arabic error keys in src/i18n/ar/errors.json"             (T008)
Task: "English validation keys in src/i18n/en/validation.json"   (T009)
Task: "Arabic validation keys in src/i18n/ar/validation.json"    (T010)
Task: "@Public() decorator in src/common/decorators/public.decorator.ts" (T011)

# Launch RED specs together before either implementation:
Task: "Failing TokenService specs in test/unit/auth-token.spec.ts"          (T012)
Task: "Failing SessionRegistryService specs in test/unit/auth-session-registry.spec.ts" (T013)
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational (CRITICAL — blocks all stories)
3. Complete Phase 3: US1 registration
4. **STOP and VALIDATE**: registration suite green; a real patient account exists with decodable credentials
5. Demo-ready entry door for the largest user population (SC-001)

### Incremental Delivery

1. Setup + Foundational → foundation ready
2. US1 → test independently → patients can onboard (MVP!)
3. US2 → test independently → daily sign-in usable for every role, generic-failure guarantee enforced
4. US3 → test independently → long clinic workflows survive past 15 minutes with replay safety
5. Each story adds value without breaking previous ones

### Notes

- Verify RED before writing each implementation task's code (constitution IV)
- Commit after each task or logical group
- Stop at any checkpoint to validate the story independently
- Avoid: editing shared services inside story phases (change requests go back to the plan), weakening the strict replay semantics, adding composition rules to the password policy
