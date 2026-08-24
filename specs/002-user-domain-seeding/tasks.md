# Tasks: User Domain & Seed Engine

**Input**: Design documents from `/specs/002-user-domain-seeding/`

**Prerequisites**: plan.md ✅ | spec.md ✅ | research.md ✅ | data-model.md ✅ | contracts/ ✅ | quickstart.md ✅

**Tests**: INCLUDED — Constitution principle IV (Test-First Development) mandates failing tests before implementation for every micro-spec; each user story phase below starts with RED test tasks.

**Organization**: Tasks are grouped by user story so each story can be implemented, tested, and delivered independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Owning user story from spec.md (US1 = role-scoped accounts, US2 = irreversible passwords, US3 = repeatable seeding)
- Every description names exact file path(s)

## Path Conventions

Single-project layout at repository root (per plan.md): `prisma/`, `src/`, `test/unit|integration`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dependencies, configuration surface, and script wiring

- [x] T001 [P] Install `bcryptjs` as dependency and `tsx` as dev dependency (plus `@types/bcryptjs` if the installed version does not bundle TypeScript types) in package.json
- [x] T002 [P] Extend Zod env schema with `SEED_ADMIN_EMAIL` (valid email) and `SEED_ADMIN_PASSWORD` (min 8 chars) required strings, plus optional `SEED_TEST_ACCOUNTS_PASSWORD`, in src/config/env.schema.ts
- [x] T003 Add `"db:seed": "tsx prisma/seed.ts"` script to package.json (after T001; same file)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Database schema and localized message keys that ALL user stories depend on

**⚠ CRITICAL**: No user story work can begin until this phase is complete

- [x] T004 Model `enum Role {ADMIN, DOCTOR, RECEPTIONIST, PATIENT}`, `enum AccountStatus {ACTIVE, SUSPENDED}`, models `User`, `PatientProfile`, `DoctorProfile` with UNIQUE lowercase-canonical `email` and FK relations per data-model.md in prisma/schema.prisma
- [x] T005 Author migration `init_users_and_roles` (run `npm run db:migrate:dev`) and commit the generated SQL under prisma/migrations/ (depends on T004)
- [x] T006 [P] Add English message keys `users.email_taken`, `users.role_invalid`, `users.password_too_short`, `users.account_suspended` to src/i18n/en/errors.json
- [x] T007 [P] Add Arabic translations for the same four keys to src/i18n/ar/errors.json (parity enforced by existing test/unit/i18n-parity.spec.ts)

**Checkpoint**: Foundation ready — schema migrates cleanly on an empty database; message keys exist in both locales.

---

## Phase 3: User Story 1 — Provision role-scoped user accounts (Priority: P1)

**Goal**: Any account can be provisioned with exactly one of four roles, a role-appropriate profile, and case-insensitive unique email; SUSPENDED accounts are unusable.

**Independent Test**: Against a Testcontainers PostgreSQL, provision one account per role (profiles appear only for PATIENT/DOCTOR), reject an unknown role, reject duplicate emails differing only by case (`Jane@X.com` vs `jane@x.com`), and confirm a SUSPENDED account fails `requireActiveForVerification`.

### Tests for User Story 1 (write FIRST, ensure RED)

- [x] T008 [P] [US1] Failing unit tests for boundary rules (role whitelist, email lowercase canonicalization, password-length policy trigger, profile-field requirements) with a stubbed Prisma client in test/unit/users-provisioning-rules.spec.ts
- [x] T009 [P] [US1] Failing integration tests against real PostgreSQL: per-role creation incl. profile matrix, invalid-role rejection, two concurrent provisions of the same email → exactly one succeeds / other maps P2002 to `EmailTakenError`, SUSPENDED account rejected by `requireActiveForVerification` in test/integration/users-provisioning.integration.spec.ts

### Implementation for User Story 1

- [x] T010 [US1] Implement typed domain errors `EmailTakenError`, `RoleInvalidError`, `PasswordPolicyError`, `AccountSuspendedError` carrying their i18n keys per contracts/internal-services.md in src/modules/users/errors.ts
- [x] T011 [US1] Implement `UsersService.provisionAccount(input)` (validate role → enforce ≥8-char password → canonicalize email lowercase → transactional insert of user + optional PatientProfile/DoctorProfile → map P2002) and `requireActiveForVerification(status)` per contracts/internal-services.md in src/modules/users/users.service.ts (depends on T010)
- [x] T012 [US1] Create `UsersModule` providing/exporting `UsersService` and register it in src/app.module.ts via src/modules/users/users.module.ts (GREEN gate: T008 + T009 pass; depends on T011)

**Checkpoint**: User Story 1 independently functional — `npm run test` and `npm run test:integration` green for provisioning suites.

---

## Phase 4: User Story 2 — Store passwords irreversibly (Priority: P1)

**Goal**: Passwords exist only as salted bcrypt hashes (cost 12); identical passwords never collide on the same hash; verification is reliable and leak-free.

**Independent Test**: Hash a known password → stored value is not the plaintext and differs across two calls; correct password verifies, wrong password and malformed hashes return `false`; sub-8-char input throws `PasswordPolicyError`; two accounts sharing one password store different hashes (SC-002).

### Tests for User Story 2 (write FIRST, ensure RED)

- [x] T013 [P] [US2] Failing unit tests: hash ≠ plaintext, unique salts for identical inputs, correct-verifies/wrong-fails, malformed/foreign hash returns false (never throws), cost-12 marker present in hash string, policy violation throws in test/unit/password-hash.spec.ts
- [x] T014 [P] [US2] Failing integration tests over real rows: provisioned accounts persist only `passwordHash` (no plaintext column/value anywhere in the record), identical passwords across two accounts yield distinct stored hashes, and `verify()` round-trips against persisted values in test/integration/password-storage.integration.spec.ts

### Implementation for User Story 2

- [x] T015 [US2] Implement `PasswordHashService.hash(plaintext)` (bcrypt cost 12, random per-call salt, throws `PasswordPolicyError` < 8 chars) and `verify(plaintext, hash)` (returns false on malformed hashes, constant-safe comparison, never logs inputs) per contracts/internal-services.md in src/modules/users/password-hash.service.ts (RED gate satisfied by T013/T014)
- [x] T016 [US2] Provide and export `PasswordHashService` from `UsersModule` and inject it into `UsersService.provisionAccount` so persisted accounts use hashed credentials in src/modules/users/users.module.ts (GREEN gate: T013 + T014 pass; depends on T015)

**Checkpoint**: User Stories 1 AND 2 independently green; stored records contain zero recoverable plaintext.

---

## Phase 5: User Story 3 — Repeatable environment seeding (Priority: P2)

**Goal**: One command takes an empty environment to a usable state: initial ADMIN from deployment config plus non-production test accounts; re-runs change nothing; production seeds the administrator only.

**Independent Test**: Run `runSeed()` twice against an empty Testcontainers database → first run creates 4 accounts (development mode), second run reports `exists` for all and mutates nothing (identical row inventory); with `NODE_ENV=production` only the ADMIN exists; missing `SEED_ADMIN_EMAIL` exits code 1 BEFORE any write.

### Tests for User Story 3 (write FIRST, ensure RED)

- [x] T017 [P] [US3] Failing integration tests driving exported `runSeed()` against Testcontainers PostgreSQL: fresh-run inventory (admin + DOCTOR/RECEPTIONIST/PATIENT test accounts), idempotent second run (zero duplicates, zero updates — assert `updatedAt` unchanged), production-mode creates admin only, loud config-failure path (exit code semantics, pre-write failure) per contracts/seed-cli.md in test/integration/users-seeding.integration.spec.ts

### Implementation for User Story 3

- [x] T018 [US3] Implement seeder: exported `runSeed(env)` + CLI entry (`main()` reading validated env from src/config/env.schema.ts) — fail-fast config validation (exit 1 pre-write), single transaction wrapping all inserts, insert-if-absent upsert-by-email semantics, `NODE_ENV=production` skips test accounts, stdout `<email> <role> created|exists` summary + final counts, exit 0 success / 2 on database failure with rollback in prisma/seed.ts (GREEN gate: T017 passes; depends on T011, T015)

**Checkpoint**: All three user stories functional; `npm run db:seed` behaves per contract on empty AND seeded databases.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Configuration documentation and full-gate verification across all stories

- [x] T019 [P] Document `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, optional `SEED_TEST_ACCOUNTS_PASSWORD` (with non-production-only comment) in .env.example
- [x] T020 Run all quality gates: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run test:integration` — zero errors, i18n parity green, strict-mode clean (Constitution quality gates)
- [x] T021 Execute quickstart.md scenarios 1–4 verbatim (fresh seed → row SELECT → idempotent re-run → missing-config failure) and confirm every expected outcome

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none — start immediately (T001 ∥ T002; T003 after T001, shares package.json)
- **Foundational (Phase 2)**: after Setup — BLOCKS all stories (T004 → T005; T006 ∥ T007)
- **US1 (Phase 3)** → **US2 (Phase 4)** → **US3 (Phase 5)**: sequential in priority order; US2 consumes `PasswordHashService` from US1's module wiring, US3's seeder composes both services
- **Polish (Phase 6)**: after all stories complete

### User Story Dependencies

- **US1**: Foundational only — no cross-story dependencies
- **US2**: needs US1's `UsersModule`/errors (T010–T012) for integration round-trip tasks
- **US3**: needs US1 provisioning rules + US2 hashing inside `runSeed`

### Within Each Story

Tests (RED) → domain/service implementation (GREEN) → module registration; never implement before its failing test exists.

### Parallel Opportunities

- T001 ∥ T002 (different files); T006 ∥ T007; T008 ∥ T009; T013 ∥ T014; T017 alone; T019 independent
- With staffing, a second engineer can pre-write US2/US3 test files while US1 implements (files do not overlap)

---

## Parallel Example: User Story 1

```bash
# Launch both RED test tasks together (different files):
Task: "T008 unit provisioning rules → test/unit/users-provisioning-rules.spec.ts"
Task: "T009 integration provisioning → test/integration/users-provisioning.integration.spec.ts"

# Then implement sequentially: T010 → T011 → T012 until GREEN.
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phases 1–2 (setup + foundation)
2. Phase 3 → verify provisioning suites GREEN
3. **STOP and VALIDATE**: accounts of all four roles provable with correct profiles/uniqueness — the domain model other specs build on exists

### Incremental Delivery

- +US2: credential security provable (SC-002) → auth spec (003) unblocked
- +US3: operators can bootstrap environments (SC-003) → quickstart fully executable

### Notes

- Commit after each task or logical group; keep PRs per story where possible
- Never log plaintext passwords or raw hash material (FR-004)
- Stop at any story checkpoint — the feature remains shippable/independently testable
