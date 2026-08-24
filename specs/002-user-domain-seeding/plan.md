# Implementation Plan: User Domain & Seed Engine

**Branch**: `002-user-domain-seeding` | **Date**: 2026-08-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-user-domain-seeding/spec.md`

## Summary

Model the user domain (User, Role enum {ADMIN, DOCTOR, RECEPTIONIST, PATIENT}, AccountStatus {ACTIVE, SUSPENDED}, PatientProfile, DoctorProfile) behind a UsersModule with irreversible password hashing (bcrypt, cost 12), and provide an idempotent database seeder that provisions the initial administrator from deployment configuration plus non-production test accounts. No HTTP endpoints are added in this feature (seed-only provisioning per Clarifications). Builds directly on the existing Phase 0 foundation (NestJS 11 bootstrap, Prisma 7 + PostgreSQL 16, Redis module, i18n EN/AR error formatting).

## Technical Context

**Language/Version**: TypeScript 5.9 strict mode (`tsc --noEmit` gates merges), Node.js >=24 <25

**Primary Dependencies**: NestJS 11, Prisma 7 ORM with `@prisma/adapter-pg`, Zod 4 (env validation), nestjs-i18n 10, class-validator/class-transformer; NEW: `bcryptjs` (password hashing), `tsx` (seed script runner)

**Storage**: PostgreSQL 16 — schema changes only via committed Prisma migrations; Redis 7 exists in the stack but is unused by this feature

**Testing**: Jest 30 multi-project (`unit` / `integration` / `e2e`), ts-jest, Supertest, Testcontainers (`postgres:16`, `redis:7`) for integration tests — engine mocks prohibited

**Target Platform**: Node.js server process; local dev via docker-compose (PostgreSQL 16 + Redis 7); production target Linux containers

**Project Type**: web-service (NestJS modular monolith)

**Performance Goals**: Full seed of an empty database in under 30 seconds (SC-003); a single hash verification completes well within login latency budgets (<250 ms at cost 12)

**Constraints**: Zero implicit `any`; all rejection messages keyed and present in BOTH `src/i18n/en` and `src/i18n/ar` (parity unit-test gate); seed-only provisioning — no runtime account-management capability (FR-013); SUSPENDED accounts fail verification (FR-014); administrator credentials exclusively from environment configuration

**Scale/Scope**: One bounded module (`src/modules/users`), one migration (`init_users_and_roles`), 4 roles × 2 states, small user table (clinic staff + patients; thousands of rows, not millions)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|-----------|--------|----------|
| I. Strict Type Safety | PASS | All new code in TS strict mode; no `any` escapes planned; `tsc --noEmit` gate already configured (`npm run typecheck`) |
| II. Relational Data Integrity | PASS | Uniqueness (case-insensitive email), role/status enums, and FK relations enforced at DB level via versioned Prisma migration; seeding wrapped in one transaction |
| III. Validation at the Boundary | PASS | Seed inputs validated through extended Zod env schema (`SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`); provisioning service validates role/password policy before persistence |
| IV. Test-First Development | PASS | Tasks will mandate failing tests first: unit tests for hashing/provisioning logic, Testcontainer-based integration tests running the real seeder twice against real PostgreSQL (idempotency) |
| V. Localization First | PASS | New message keys added to both `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`; existing `i18n-parity.spec.ts` fails the build on missing keys |

Stack requirements: NestJS / PostgreSQL-via-Prisma / nestjs-i18n / Jest+Supertest+Testcontainers — all honored. Redis not required here (no session state in this spec).

**Post-Phase-1 re-check**: PASS — design introduces no violations; Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/002-user-domain-seeding/
├── plan.md              # This file
├── research.md          # Phase 0 output — decisions & rationale
├── data-model.md        # Phase 1 output — entities, fields, rules, transitions
├── quickstart.md        # Phase 1 output — end-to-end validation guide
├── contracts/           # Phase 1 output — internal service & CLI contracts
│   ├── internal-services.md
│   ├── seed-cli.md
│   └── i18n-keys.md
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created here)
```

### Source Code (repository root)

```text
prisma/
├── schema.prisma                          # EDIT: Role, AccountStatus enums; User, PatientProfile, DoctorProfile
├── migrations/<timestamp>_init_users_and_roles/migration.sql
└── seed.ts                                # NEW: idempotent seeder entry point

src/
├── config/
│   └── env.schema.ts                      # EDIT: + SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD
└── modules/
    └── users/                             # NEW module (mirrors src/modules/redis conventions)
        ├── users.module.ts
        ├── users.service.ts               # provisioning + suspend/unusable-account rules
        ├── errors.ts                      # typed domain errors mapped to i18n keys
        └── password-hash.service.ts       # bcrypt hash/verify, cost 12

test/
├── unit/
│   ├── password-hash.spec.ts              # NEW
│   └── users-provisioning-rules.spec.ts   # NEW (pure logic parts)
└── integration/
    └── users-seeding.integration.spec.ts  # NEW (Testcontainers PostgreSQL; runs seed twice)
```

**Structure Decision**: Extend the established modular-monolith layout — one new domain module under `src/modules/users` following the flat service-file convention of `src/modules/redis`; schema and seeder live under `prisma/`. No HTTP layer is added because this feature exposes no endpoints.

## Complexity Tracking

> No constitution violations — table intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
