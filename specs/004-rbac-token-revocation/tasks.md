---
description: "Task list for 004-rbac-token-revocation implementation"
---

# Tasks: Role-Based Access Control & Immediate Session Revocation

**Input**: Design documents from `/specs/004-rbac-token-revocation/`

**Prerequisites**: plan.md ✅ | spec.md ✅ | research.md ✅ | data-model.md ✅ | contracts/ ✅ | quickstart.md ✅

**Tests**: INCLUDED — Constitution IV (Test-First Development) is NON-NEGOTIABLE: every task group writes failing Jest/Supertest specs FIRST (red), implements minimally (green), then refines. Redis/PostgreSQL-dependent integration specs run against real Testcontainers (`test/setup/containers.ts`), never engine mocks.

**Organization**: Grouped by user story (spec.md US1 P1, US2 P1, US3 P2) so each story is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Owning user story ([US1], [US2], [US3])
- Exact file paths included in every description

## Path Conventions

Single-project NestJS modular monolith (per plan.md): source in `src/`, tests in `test/{unit,integration,e2e}/`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Infrastructure toggles and a verified-green baseline before any feature code.

- [X] T001 [P] Enable Redis append-only persistence for restart durability (research D3): add `command: ["redis-server", "--appendonly", "yes", "--appendfsync", "everysec"]` to the `redis` service in docker-compose.yml
- [X] T002 Verify baseline quality gates pass BEFORE changes: run `npm run typecheck`, `npm run lint`, `npm run test:all` and record results (any pre-existing failure must be fixed or explicitly waived before proceeding)

**Checkpoint**: Baseline green; revocation entries can survive Redis container restarts.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared type/store plumbing required by BOTH US1 (registry read) and US3 (sign-out write). No user story work starts until complete.

**⚠ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T003 [P] Extend `AuthContext` with `jti: string` and `exp: number` in src/common/guards/jwt-auth.guard.ts and populate both from `VerifiedAccessClaims` in `canActivate` (research D10; additive — existing consumers unaffected)
- [X] T004 [P] Export a typed `CACHE_STORE` injection token from src/modules/redis/redis.module.ts bound to `CacheService`, satisfying the `RevocationStore` port shape from contracts/internal-services.md (set/get only; keeps unit specs free of ioredis)

**Checkpoint**: Foundation ready — user story implementation can begin.

---

## Phase 3: User Story 1 — Protected Access by Default (Priority: P1) 🔥 MVP

**Goal**: Every protected request is checked against the revocation registry (FR-004); revoked credentials and registry outages are denied with the SAME uniform localized 401 envelope — never degrade to allow.

**Independent Test**: Seed `auth:revoked:{jti}` directly in Testcontainer Redis for a live token → presentation returns 401 identical to missing/expired/tampered; stop Redis → ANY valid credential gets 401 with server log `reason=revocation_check_unavailable`; restart Redis → valid traffic recovers. (Spec US1 Independent Test + Edge Cases.)

### Tests for User Story 1 (write FIRST, confirm RED)

> **NOTE: These MUST fail before implementation exists (Constitution IV).**

- [X] T005 [P] [US1] RED unit spec test/unit/revocation-registry.spec.ts: key layout `auth:revoked:{jti}`, value=`sid`, TTL = floor(exp−now) clamped ≥1 s, no write when ≤0, `isRevoked` true/false, store failure ⇒ `RevocationCheckUnavailableError` (stub `CACHE_STORE`; contracts/internal-services.md)
- [X] T006 [P] [US1] RED integration spec test/integration/auth-revocation-check.integration.spec.ts (Testcontainers PG+Redis): (a) valid token passes; (b) seeded revocation key for that token's jti ⇒ 401 envelope IDENTICAL byte-for-byte to no-credential case; (c) Redis container stopped ⇒ valid token still 401 (fail-closed) and restored ⇒ recovers; asserts `event=auth_denied reason=…` structured log lines via Logger spy (SC-007, research D9)

### Implementation for User Story 1

- [X] T007 [US1] Implement `RevocationRegistryService` in src/modules/auth/revocation-registry.service.ts per contracts/internal-services.md (`revoke` with TTL clamp, `isRevoked`, typed unavailability error wrapping `CacheStoreUnavailableError`); export it from src/modules/auth/auth.module.ts (depends on T003, T004, T005)
- [X] T008 [US1] Make `JwtAuthGuard.canActivate` async in src/common/guards/jwt-auth.guard.ts: after `verifyAccess`, reject revoked jti AND handle `RevocationCheckUnavailableError` with the SAME generic 401 (`auth.access_invalid`) envelope; add `event=auth_denied reason=no_credential|invalid_credential|revoked|revocation_check_unavailable path=… credentialId=…|none` logging (depends on T005–T007)

**Checkpoint**: US1 fully functional alone — deny-by-default now includes revocation awareness and fail-closed outage semantics (SC-001 observable).

---

## Phase 4: User Story 2 — Role-Scoped Authorization (Priority: P1)

**Goal**: Capabilities declare allowed roles via `@Roles(...)`; mismatches get a DISTINCT localized 403 FORBIDDEN with zero side effects; undeclared-role metadata fails at startup (FR-002/003/008/009/010).

**Independent Test**: Four seeded roles call `GET /api/v1/demo/admin-only`: ADMIN succeeds; DOCTOR/RECEPTIONIST/PATIENT get identical localized 403 (en + ar); all four still reach unrestricted `/auth/me`; a revoked-and-mismatched token gets 401 not 403 (precedence).

### Tests for User Story 2 (write FIRST, confirm RED)

- [X] T009 [P] [US2] RED unit spec test/unit/roles-decorator.spec.ts: `@Roles('ADMIN')` stores `Role[]` under ROLES_KEY (method + class targets); referencing an undefined role string THROWS at decoration time (FR-008 fail-fast, research D5)
- [X] T010 [P] [US2] RED unit spec test/unit/roles-guard.spec.ts: no metadata ⇒ allow any populated AuthContext; empty array ⇒ allow; role NOT in declared set ⇒ throws `ForbiddenAccessError` carrying `i18nKey='auth.forbidden'`, `httpStatus=403`, `errorCategory='FORBIDDEN'`; permitted role ⇒ true; guard never reads headers/tokens (contracts/internal-services.md)
- [X] T011 [P] [US2] RED integration spec test/integration/auth-rbac.integration.spec.ts (Testcontainers): full four-role matrix vs /demo/admin-only (ADMIN 200 `{ok:true}`; others 403 FORBIDDEN, EN + AR bodies per contracts/rbac-http-api.md); forbidden body never names required roles; cross-checked /auth/me open to ALL roles; revoked+mismatched token ⇒ 401 wins over 403 (Edge Case precedence)

### Implementation for User Story 2

- [X] T012 [P] [US2] Create src/common/decorators/roles.decorator.ts: `ROLES_KEY`, `Roles(...roles: Role[])` with eager membership validation against the Prisma Role enum set throwing at decoration time (green T009; depends on nothing else)
- [X] T013 [P] [US2] Add `ForbiddenAccessError` (i18nKey/httpStatus/errorCategory shape per http-exception.filter.ts `LocalizedDomainError`) to src/modules/auth/errors.ts
- [X] T014 [P] [US2] Add `'FORBIDDEN'` to `ErrorCategory` union, `CATEGORY_VALUES`, and `FALLBACK_TEXT` in src/common/filters/http-exception.filter.ts (EN text per contracts/i18n-keys.md)
- [X] T015 [P] [US2] Add `"forbidden"` under `auth` in BOTH src/i18n/en/errors.json ("You do not have permission to perform this action") and src/i18n/ar/errors.json ("لا تملك الإذن للقيام بهذا الإجراء") — existing test/unit/i18n-parity.spec.ts is the build gate
- [X] T016 [US2] Implement `RolesGuard` in src/common/guards/roles.guard.ts: sync `canActivate`, `Reflector.getAllAndOverride<Role[]>(ROLES_KEY, [handler, class])`, absent/empty ⇒ allow, mismatch ⇒ `ForbiddenAccessError` (zero side effects), emits `event=authz_forbidden userId=… role=… requiredCount=N path=…` (depends on T010, T013)
- [X] T017 [US2] Register `{ provide: APP_GUARD, useClass: RolesGuard }` AFTER JwtAuthGuard in src/app.module.ts providers (registration order = documented enforcement order, research D4) and export `RevocationRegistryService` wiring stays intact (depends on T016)
- [X] T018 [P] [US2] Create src/modules/demo/demo-rbac.controller.ts with `GET /demo/admin-only`, `@Roles('ADMIN')`, NO `@Public()` (class-level @Public on DemoController would override method metadata — research D8); register in DemoModule (non-production only) (depends on T012)

**Checkpoint**: US2 fully functional alongside US1 — both P1 stories independently demonstrable (SC-002 observable).

---

## Phase 5: User Story 3 — Explicit Sign-Out with Immediate Revocation (Priority: P2)

**Goal**: `POST /auth/signout` blocklists ONLY the presented access credential within 1 s; rejection persists across service restarts until natural expiry; double sign-out answers standard 401.

**Independent Test**: Sign in → sign out (200 `{signedOut:true}`) → immediate replay of the same token to any protected route = 401; second sign-out attempt = 401; restart ONLY the API process against the same Redis ⇒ replay STILL 401 within validity window (FR-005/006, SC-003/SC-004).

### Tests for User Story 3 (write FIRST, confirm RED)

- [X] T019 [P] [US3] RED integration spec test/integration/auth-signout.integration.spec.ts (Testcontainers): sign-in ⇒ `POST /auth/signout` 200 `{"signedOut":true}`; replay `/auth/me` <1 s ⇒ 401 uniform envelope; repeat sign-out with revoked token ⇒ 401 (US3 scenario 3); create module instance #2 against SAME containers (service restart simulation) ⇒ replay still 401; entry auto-expires at natural expiry (key TTL ≤ remaining validity); Logger spy asserts `event=session_revoked userId=… sessionId=… credentialId=… ttlSeconds=…`

### Implementation for User Story 3

- [X] T020 [US3] Add `signOut(auth: AuthContext)` to src/modules/auth/auth.service.ts: compute `ttlSeconds = floor(exp − Date.now()/1000)` clamped ≥1, call `RevocationRegistryService.revoke(auth.jti, auth.sessionId, ttlSeconds)`, log `event=session_revoked …` (depends on T007, T003, T019)
- [X] T021 [US3] Add `@Post('signout')` `@HttpCode(HttpStatus.OK)` route to src/modules/auth/auth.controller.ts taking `@CurrentAuth() auth: AuthContext`, returning `{ signedOut: true }`; NO `@Public()` decorator (route is protected by default — double sign-out therefore hits the guard's revocation check) (depends on T020)

**Checkpoint**: All three user stories independently functional (US3 builds on US1's registry — by design, not coupling).

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Production-readiness verification spanning all stories.

- [X] T022 [P] Extend test/e2e/startup-validation.e2e.spec.ts: production-mode boot does NOT mount `/demo/admin-only` (DemoModule conditional import) while global guards remain registered; non-production boot exposes it
- [X] T023 Run FULL constitutional quality gates and fix findings: `npm run typecheck` (strict, zero implicit any), `npm run lint` (no new suppressions), `npm run test:all` (unit + integration incl. Testcontainers + e2e), i18n parity green (both locales contain `errors.auth.forbidden`)
- [ ] T024 Execute quickstart.md scenarios S1–S5 end-to-end against docker-compose stack (seeded accounts) and record outcomes; any deviation is a defect against spec.md acceptance scenarios, not a doc bug

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none — start immediately (T001 ∥ T002)
- **Foundational (Phase 2)**: after Setup — BLOCKS all user stories (T003 ∥ T004)
- **US1 (Phase 3)**: after Foundational — MVP increment
- **US2 (Phase 4)**: after Foundational; INDEPENDENT of US3, soft-depends on US1 only for the revoked-vs-mismatched precedence case in T011 (falls back gracefully if run sequentially in priority order)
- **US3 (Phase 5)**: depends on US1 (T007 registry + T003 AuthContext) — scheduled after US2 purely by priority numbering
- **Polish (Phase 6)**: after all stories complete

### User Story Dependencies

- **US1**: Foundational only. Fully testable without US2/US3 (revocation keys seeded directly in tests).
- **US2**: Foundational only. Guard/decorator/filter/i18n are self-contained; probe route lives in its own controller file.
- **US3**: Reuses US1's `RevocationRegistryService` (read/write halves of one entity — placed in earliest story per data-model rules). Endpoint + service use-case are new files/methods.

### Within Each User Story

1. RED specs first (T005+T006 / T009+T010+T011 / T019) — confirm failing
2. Minimal implementation to green (registry → guard; decorator → error/category/i18n → guard → registration → probe; service → route)
3. Checkpoint validation before next priority

### Parallel Opportunities

- Phase 1: T001 ∥ T002 · Phase 2: T003 ∥ T004
- US1 red specs: T005 ∥ T006
- US2: ALL red specs parallel (T009∥T010∥T011); ALL leaf-file implementations parallel (T012, T013, T014, T015, T018)
- Cross-story (if staffed): US2 can proceed while US1's T007/T008 finish — different files entirely

---

## Parallel Example: User Story 2

```bash
# Launch all RED specs together:
Task: "T009 roles-decorator.spec.ts in test/unit/"
Task: "T010 roles-guard.spec.ts in test/unit/"
Task: "T011 auth-rbac.integration.spec.ts in test/integration/"

# After RED confirmed, launch independent leaf implementations together:
Task: "T012 src/common/decorators/roles.decorator.ts"
Task: "T013 src/modules/auth/errors.ts (ForbiddenAccessError)"
Task: "T014 src/common/filters/http-exception.filter.ts (FORBIDDEN)"
Task: "T015 src/i18n/{en,ar}/errors.json (auth.forbidden)"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 Setup → Phase 2 Foundational
2. Phase 3 US1 (T005–T008) → **STOP and VALIDATE**: S1-style checks + fail-closed drill
3. Deny-by-default now covers revocation even before sign-out exists (entries seedable operationally)

### Incremental Delivery

1. Setup + Foundational → foundation ready
2. US1 → validate → MVP security backbone
3. US2 → validate → role boundaries enforced fleet-wide (one decorator away per route)
4. US3 → validate → instant logout shipped (P2 completes scope)
5. Polish → gates + quickstart proof → ready for review

### Parallel Team Strategy

1. Team lands Setup + Foundational together
2. Developer A: US1 → then US3 (shared registry context)
3. Developer B: US2 (fully disjoint files except final app.module.ts registration — coordinate T017)
4. Each checkpoint validates independently before merge

---

## Notes

- [P] = different files, no dependencies on incomplete tasks
- [Story] labels map to spec.md user stories for traceability
- Every RED spec must be observed failing before its implementation task starts (Constitution IV)
- Commit after each task or logical group; stop at every checkpoint to validate the story alone
- Avoid: editing jwt-auth.guard.ts concurrently (US1 T008 owns it), editing app.module.ts outside T017, adding success-message i18n keys (contract prohibits them)
