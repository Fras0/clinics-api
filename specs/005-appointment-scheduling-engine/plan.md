# Implementation Plan: Clinic Scheduling & Appointment Engine

**Branch**: `005-appointment-scheduling-engine` | **Date**: 2026-08-25 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-appointment-scheduling-engine/spec.md`

## Summary

Deliver Phase 2 of the roadmap (PLAN.md SPEC-020/021/022) as three cooperating modules on the existing NestJS monolith: `clinics` (clinic locations plus receptionist-to-clinic assignments), `scheduling` (doctor weekly working windows, time off, and slot computation), and `appointments` (booking, lifecycle, and immutable change history).

The load-bearing technical decision is how single occupancy is guaranteed (FR-012). Correctness rests on a **PostgreSQL partial unique index** on `(doctorId, startsAt)` restricted to active statuses — the database, not application code, is the arbiter, satisfying Constitution II. A **Redis try-lock** via the existing `DistributedLockService` sits in front of it purely to convert the loser's experience from a raw constraint violation into a fast localized conflict, and its unavailability fails the booking closed (FR-032). Slot arithmetic runs in each clinic's fixed IANA timezone (FR-031) using stored local-time minute offsets, keeping all instants in `timestamptz`.

Everything else builds on primitives already in the repo: the global `JwtAuthGuard` → `RolesGuard` pipeline, `@Roles()` metadata, the `LocalizedDomainError` contract consumed by `HttpExceptionFilter`, `PrismaService.runInTransaction`, and the EN/AR catalogs gated by `test/unit/i18n-parity.spec.ts`.

## Technical Context

**Language/Version**: TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`, zero implicit `any`) on Node.js 24 LTS (`>=24.0.0 <25.0.0`)

**Primary Dependencies**: NestJS 11.2.1, Prisma 7.9.1 / `@prisma/client` 7.9.1, `ioredis` 5.11.1 (via existing `DistributedLockService`), `nestjs-i18n` 10.8.5, `class-validator` 0.15.1 + `class-transformer` 0.5.1, plus one new runtime dependency: `luxon` for IANA timezone arithmetic (see [research.md](./research.md), Decision 3)

**Storage**: PostgreSQL 16 via Prisma as sole system of record — 6 new models, 3 new enums, one migration containing Prisma-generated DDL plus two hand-written partial unique indexes. Redis 7 holds only ephemeral slot locks (no state of record).

**Testing**: Jest 30 unit project (`npm test`) + Supertest 7 / Testcontainers 11 integration project (`npm run test:integration`) against real `postgres:16` and `redis:7`; Red-Green-Refactor mandatory (Constitution IV)

**Target Platform**: Linux containers; API served under the `api/v1` global prefix (`/health` excluded)

**Performance Goals**: Slot listing and any appointment page under 3 s including a doctor with a full 8-hour day and a year of history (SC-003, SC-009, SC-010); released time reappears as available within 1 s (SC-006)

**Constraints**: Zero double-bookings across 100 trials of 10 concurrent requests (SC-001); fail closed when the lock is unavailable (FR-032); cross-tenant reads must not disclose existence, so they answer 404 rather than 403 (FR-024); every user-facing message keyed in EN and AR (Constitution V); page size hard-capped at 100 with over-cap requests rejected rather than silently clamped (FR-025)

**Scale/Scope**: Single-region practice; tens of clinics, hundreds of doctors, low-thousands of appointments per day. Roughly 30 new source files across 3 modules and 6 new test suites; no changes to auth, users, or health.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|-----------|-----------|--------|
| I. Strict Type Safety | All new enums (`AppointmentStatus`, `Weekday`, `AppointmentEventType`) come from the Prisma client, so DTOs, the transition table, and guards share one source of truth. The transition table is typed `Readonly<Record<AppointmentStatus, readonly AppointmentStatus[]>>`, making an unhandled status a compile error. No `any` planned; `noUncheckedIndexedAccess` forces explicit handling of slot-array lookups. | PASS |
| II. Relational Data Integrity | PostgreSQL is the arbiter of single occupancy via a partial unique index, not application checks — the Redis lock is an optimization layer that cannot be the sole guarantee. All FK relations, the receptionist-assignment join table, and the history table are declared in Prisma and shipped as a versioned migration. Every write that touches more than one row (appointment + history entry, reschedule, assignment replacement) runs inside `PrismaService.runInTransaction`. | PASS |
| III. Validation at the Boundary | Every new endpoint takes a typed DTO validated by the global `I18nValidationPipe` (`whitelist: true` already rejects unknown properties). Query strings use dedicated DTOs (`ListAppointmentsQueryDto`, `AvailableSlotsQueryDto`) with `@Type`/`@Transform` coercion, so page size, dates, and UUIDs are validated before any service runs. | PASS |
| IV. Test-First Development (NON-NEGOTIABLE) | Pure logic (slot generation, transition table, cutoff and no-show time rules, page-size bounds) gets unit specs written red first. Every guarantee that depends on real infrastructure — the concurrency trial, the partial unique index, transaction rollback, lock-outage fail-closed — runs against Testcontainers PostgreSQL and Redis, never mocks, reusing `startInfrastructure()` and `createIntegrationApp()`. | PASS |
| V. Localization First (EN & AR) | Around 20 new keys land under new `errors.clinics`, `errors.scheduling`, and `errors.appointments` namespaces in both `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`, plus new `validation.*` field keys. The existing `i18n-parity.spec.ts` fails the build on any locale gap. No hardcoded user-facing strings. | PASS |
| Normative Tech Stack | NestJS, PostgreSQL+Prisma, Redis+ioredis, nestjs-i18n, Jest+Supertest+Testcontainers — no substitutions. `luxon` is an additive date-arithmetic utility, not a replacement for any normative component (justified in Complexity Tracking). | PASS |

**Gate result**: No violations. One additive dependency is recorded in Complexity Tracking for transparency. **Post-design re-check (after Phase 1): still clean** — the design introduced no new storage engine, no bypass of the pipe/guard/filter pipeline, no untyped metadata, and no application-only uniqueness guarantee.

## Project Structure

### Documentation (this feature)

```text
specs/005-appointment-scheduling-engine/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── clinics-scheduling-http-api.md
│   ├── appointments-http-api.md
│   ├── internal-services.md
│   └── i18n-keys.md
├── checklists/
│   └── requirements.md  # Spec quality checklist (already passing 16/16)
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
prisma/
├── schema.prisma                                  # EXTENDED — 6 models, 3 enums (see data-model.md)
└── migrations/
    └── 2026XXXXXXXXXX_init_scheduling_appointments/
        └── migration.sql                          # NEW — DDL + 2 hand-written partial unique indexes

src/
├── config/
│   ├── env.schema.ts                              # EXTENDED — 4 scheduling env vars (Zod)
│   └── configuration.ts                           # EXTENDED — mapped into ApplicationConfiguration
├── common/
│   ├── dto/
│   │   └── pagination.query-dto.ts                # NEW — shared page/pageSize DTO (FR-025)
│   ├── pagination.ts                              # NEW — Page<T> envelope + bounds helpers
│   ├── time/
│   │   └── clinic-time.ts                         # NEW — IANA tz arithmetic (luxon boundary)
│   └── filters/http-exception.filter.ts           # EXTENDED — SERVICE_UNAVAILABLE category
├── modules/
│   ├── clinics/
│   │   ├── clinics.module.ts                      # NEW
│   │   ├── clinics.controller.ts                  # NEW — FR-001
│   │   ├── clinics.service.ts                     # NEW
│   │   ├── receptionist-assignments.controller.ts # NEW — FR-027
│   │   ├── receptionist-assignments.service.ts    # NEW — clinic-scope lookups (FR-024)
│   │   ├── errors.ts                              # NEW — localized domain errors
│   │   └── dto/                                   # create/update clinic, assign clinics
│   ├── scheduling/
│   │   ├── scheduling.module.ts                   # NEW
│   │   ├── schedules.controller.ts                # NEW — FR-002/004/006
│   │   ├── schedules.service.ts                   # NEW — overlap + time-off conflict rules
│   │   ├── slots.controller.ts                    # NEW — FR-007..010
│   │   ├── slot-generation.ts                     # NEW — PURE, unit-tested first
│   │   ├── errors.ts                              # NEW
│   │   └── dto/                                   # window, time-off, available-slots query
│   └── appointments/
│       ├── appointments.module.ts                 # NEW
│       ├── appointments.controller.ts             # NEW — FR-011..026
│       ├── appointments.service.ts                # NEW — booking/reschedule/cancel/status
│       ├── booking-lock.service.ts                # NEW — DistributedLockService wrapper (FR-012/032)
│       ├── appointment-transitions.ts             # NEW — PURE transition table (FR-017)
│       ├── appointment-policy.ts                  # NEW — PURE cutoff + no-show rules (FR-021/023)
│       ├── appointment-history.service.ts         # NEW — immutable events (FR-028/029)
│       ├── appointment-access.ts                  # NEW — PURE role/scope predicates (FR-024)
│       ├── errors.ts                              # NEW
│       └── dto/                                   # book, reschedule, cancel, status, list query
├── i18n/
│   ├── en/{errors,validation}.json                # EXTENDED
│   └── ar/{errors,validation}.json                # EXTENDED
└── app.module.ts                                  # EXTENDED — register 3 new modules

test/
├── unit/
│   ├── slot-generation.spec.ts                    # NEW (red first) — FR-007..010, remainder, past times
│   ├── appointment-transitions.spec.ts            # NEW (red first) — full 5x5 matrix, FR-017
│   ├── appointment-policy.spec.ts                 # NEW (red first) — cutoff FR-021, no-show FR-023
│   ├── appointment-access.spec.ts                 # NEW (red first) — FR-024 scope predicates
│   ├── clinic-time.spec.ts                        # NEW (red first) — DST boundaries, FR-031
│   └── pagination.spec.ts                         # NEW (red first) — defaults/cap, FR-025
└── integration/
    ├── clinics-schedules.integration.spec.ts      # NEW — clinic CRUD, window overlap, time-off conflict
    ├── available-slots.integration.spec.ts        # NEW — multi-clinic, time off, horizon
    ├── appointment-booking.integration.spec.ts    # NEW — booking rules + patient overlap
    ├── appointment-concurrency.integration.spec.ts# NEW — 10-way race, 100 trials, lock-outage 503
    ├── appointment-lifecycle.integration.spec.ts  # NEW — transitions, cancel, reschedule, history
    └── appointment-access.integration.spec.ts     # NEW — role/clinic scoping, 404 non-disclosure, paging
```

**Structure Decision**: Single-project layout continuing the existing NestJS modular monolith — no new top-level directories. The feature splits into three modules along the spec's own seams (locations, availability, bookings) rather than one large module, because `scheduling` is read-heavy and reusable by Phase 3 follow-ups while `appointments` owns all transactional writes. Cross-cutting pagination and timezone helpers live in `src/common/` beside the existing `locale.ts`, matching where `public.decorator.ts` and `jwt-auth.guard.ts` already sit. Pure decision logic is deliberately extracted into dependency-free files (`slot-generation.ts`, `appointment-transitions.ts`, `appointment-policy.ts`, `appointment-access.ts`) so Constitution IV's red-first unit specs need no Nest context, exactly as `redis-logic.spec.ts` tests lock helpers today.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| New runtime dependency `luxon` | FR-031 requires every instant interpreted in the clinic's fixed IANA timezone, and slot generation must be correct across DST transitions where a naive `+offset` is wrong for part of the year. | Hand-rolled arithmetic over `Intl.DateTimeFormat` offset probing is the only dependency-free option; it is subtle, easy to get wrong at DST boundaries, and would need more test surface than the library it replaces. `Temporal` is not available unflagged on Node 24. The dependency is additive utility code, not a substitution for any normative stack component. |
| Two hand-written SQL indexes inside a Prisma migration | Prisma's schema language cannot express a partial (`WHERE status IN (...)`) unique index, and Constitution II requires the database to enforce single occupancy rather than application code. | A plain Prisma `@@unique([doctorId, startsAt])` would permanently block rebooking a slot whose earlier appointment was cancelled, breaking FR-018 and SC-006. Enforcing uniqueness only in the service layer is exactly the application-level guarantee Constitution II rejects. |
