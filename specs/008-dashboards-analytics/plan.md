# Implementation Plan: Dashboards & Clinic Analytics

**Branch**: `008-dashboards-analytics` | **Date**: 2026-11-23 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/008-dashboards-analytics/spec.md`

## Summary

Deliver Phase 5 of the roadmap (PLAN.md SPEC-050/051) as one read-only `dashboards` module on the existing NestJS monolith. A doctor reads their own day: visit counts, the open visit, the waiting queue, and visits that still need a clinical record. An administrator reads a date-bounded clinic review: visit volume, cancellation rate, booking utilization, the busiest local start times, and the same totals clinic by clinic.

Three decisions carry the weight. **Nothing new is stored in PostgreSQL.** Both screens are derived from appointments, medical-record existence, working windows, and time off. **A doctor's next read stays current through a per-doctor generation counter in Redis**, not by scanning keys. The counter moves after a visit is booked, moved, cancelled, or changes state, and after a clinical record is created. If Redis is down, the read is calculated anyway and the write that should have moved the counter still succeeds. **Clinic-local dates are applied in PostgreSQL** for the admin review, with `startsAt AT TIME ZONE clinic.timezone`, so a year of visits is counted in the database. Slot minutes stay a pure function over the small window and time-off tables. That split is recorded in [research.md](./research.md) Decisions 2 and 3.

Revenue is out of scope. The review does not name patients. The doctor's day does not return complaint, diagnosis, notes, vitals, or prescriptions, and it does not write clinical-access audit entries.

## Technical Context

**Language/Version**: TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`, zero implicit `any`) on Node.js 24 LTS (`>=24.0.0 <25.0.0`)

**Primary Dependencies**: NestJS 11, Prisma 7 / `@prisma/client` 7, `nestjs-i18n` 10, `class-validator` 0.15 + `class-transformer` 0.5, existing `CacheService` (ioredis). No new runtime package. Luxon stays behind `src/common/time/clinic-time.ts`. The creation deadline reuses `MEDICAL_RECORD_CREATION_DEADLINE_HOURS` (default 72).

**Storage**: No new tables, enums, or migrations. Reads use existing `Appointment`, `MedicalRecord` (existence only), `DoctorWorkingWindow`, `DoctorTimeOff`, `Clinic`, `PatientProfile.fullName`, and `DoctorProfile.fullName`. Redis holds short-lived JSON copies and one integer generation counter per doctor. Redis is not the system of record.

**Testing**: Jest 30 unit project (`npm test`) for date span, rounding, slot minutes, queue assembly, and cache fail-open. Supertest 7 / Testcontainers 11 integration project (`npm run test:integration`) against real `postgres:16` and real `redis:7`. Time-dependent cases pass an explicit `now`. The database engine is not mocked.

**Target Platform**: Linux containers; API under the `api/v1` prefix

**Performance Goals**: A doctor's day, including a full schedule, in under 3 seconds (SC-001). A year-long clinic review, including a fresh calculation, in under 3 seconds (SC-006)

**Constraints**: Wrong role is `403` with the existing `auth.forbidden` key (SC-003, SC-008). The doctor route has no doctor id (FR-001). Unknown clinic is `404` (FR-014). Counts add up (SC-002). After a relevant visit or charting change, the next doctor-day read matches, and an unchanged read is at most 60 seconds old (SC-004, FR-007). An admin review may be up to 5 minutes old unless `forceRefresh=true` (FR-025, SC-009). Redis failure still returns a calculated body (SC-012, FR-027). No clinical content on either view, and no patient identity on the admin view (SC-010). Every new message key exists in English and Arabic (SC-011). Inclusive range at most 366 days (FR-013). Rates to one decimal, halves away from zero (FR-016, FR-019)

**Scale/Scope**: Same practice size as Phase 3: tens of clinics, hundreds of doctors, low thousands of visits per day. Two HTTP routes. Roughly 15 new source files in one module, plus a one-line invalidation call in the four appointment mutations and in medical-record creation. No change to auth, scheduling rules, prescriptions, follow-ups, radiology, or diagrams.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|-----------|-----------|--------|
| I. Strict Type Safety | Visit state on the wire is the Prisma `AppointmentStatus` enum. Rate results are `number \| null`, not a sentinel string. The raw aggregate row is a named type parsed at the boundary of the query helper, not `unknown` passed onward. Cache JSON is parsed into that same view type. No `any` planned. | PASS |
| II. Relational Data Integrity | No new writes, so no new transaction. Visit counts, cancellation, and booked minutes come from `Appointment` rows. Available minutes are computed from `DoctorWorkingWindow` and `DoctorTimeOff` and are not stored. Existing indexes `Appointment(doctorId, startsAt)` and `Appointment(clinicId, startsAt)` bound the reads. Redis holds copies only. | PASS |
| III. Validation at the Boundary | Both routes take a typed query DTO on the global `I18nValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`). A `doctorId` query is rejected as an unknown property. Calendar dates, UUID clinic id, and `forceRefresh` are checked before the service. Range order and the 366-day cap are domain errors with localized keys, raised before any query. | PASS |
| IV. Test-First Development (NON-NEGOTIABLE) | Date span, percent rounding, slot minutes, and day assembly are dependency-free files with red-first unit specs. Role gates, the numeric fixtures (75.0, 20.0, 33.3, 66.7), clinic naming, missing-record placement, generation invalidation, and the 5-minute admin copy run against Testcontainers Postgres and Redis. | PASS |
| V. Localization First (EN & AR) | New keys under `errors.dashboards` and `validation.dashboards`, in both locales. Catalog in [contracts/i18n-keys.md](./contracts/i18n-keys.md). `i18n-parity.spec.ts` stays the gate. Wrong-role refusals reuse `auth.forbidden`. | PASS |
| Normative Tech Stack | NestJS, PostgreSQL+Prisma, Redis, nestjs-i18n, Jest+Supertest+Testcontainers. No new dependency. Timezone aggregation uses Prisma `$queryRaw` (parameterized), which is still the Prisma client. Recorded in research Decision 3, not as a second database. | PASS |

**Gate result**: No unjustified violations. **Post-design re-check (after Phase 1): still clean.** Contracts add no audit pipeline, no retained dashboard table, no patient fields on the admin view, and no clinical fields on the doctor view. Cache invalidation cannot fail a booking or a clinical-record write.

## Project Structure

### Documentation (this feature)

```text
specs/008-dashboards-analytics/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── doctor-day-http-api.md
│   ├── admin-analytics-http-api.md
│   ├── internal-services.md
│   └── i18n-keys.md
├── checklists/
│   └── requirements.md  # Spec quality checklist (passing 16/16)
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/
├── common/time/
│   └── clinic-time.ts                              # REUSED — local date, weekday, minutes-to-instant
├── modules/dashboards/
│   ├── dashboards.module.ts                        # NEW — exports DoctorDayCache
│   ├── doctor-day.controller.ts                    # NEW — GET /dashboards/doctor/daily
│   ├── admin-analytics.controller.ts               # NEW — GET /dashboards/admin/analytics
│   ├── doctor-day.service.ts                       # NEW — load, cache, map
│   ├── admin-analytics.service.ts                  # NEW — load, cache, map
│   ├── doctor-day-cache.ts                         # NEW — generation counter + 60s copy
│   ├── admin-analytics-cache.ts                    # NEW — 300s copy, force refresh
│   ├── dashboard-dates.ts                          # NEW — PURE calendar-date rules
│   ├── dashboard-day.ts                            # NEW — PURE day assembly
│   ├── dashboard-utilization.ts                    # NEW — PURE slots, rates, ranking
│   ├── admin-analytics.query.ts                    # NEW — parameterized timezone aggregates
│   ├── errors.ts                                   # NEW
│   └── dto/
│       ├── doctor-day.query-dto.ts                 # NEW
│       └── admin-analytics.query-dto.ts            # NEW
├── modules/appointments/
│   └── appointments.service.ts                     # EXTENDED — bump doctor generation after book, reschedule, cancel, changeStatus
├── modules/medical-records/
│   └── medical-records.service.ts                  # EXTENDED — bump doctor generation after create
├── i18n/en/{errors,validation}.json                # EXTENDED
├── i18n/ar/{errors,validation}.json                # EXTENDED
└── app.module.ts                                   # EXTENDED — register DashboardsModule

test/
├── unit/
│   ├── dashboard-dates.spec.ts                     # NEW (red first)
│   ├── dashboard-day.spec.ts                       # NEW (red first)
│   ├── dashboard-utilization.spec.ts               # NEW (red first)
│   └── doctor-day-cache.spec.ts                    # NEW (red first) — fail-open and generation
└── integration/
    ├── doctor-day.integration.spec.ts              # NEW — counts, queue, clinic dates, roles, no clinical fields
    ├── doctor-day-pending.integration.spec.ts      # NEW — missing records and deadline placement
    ├── doctor-day-freshness.integration.spec.ts    # NEW — 60s copy, bump on status change and on record create
    └── admin-analytics.integration.spec.ts         # NEW — fixtures, range errors, roles, forceRefresh, no patient fields
```

**Structure Decision**: Single NestJS module with two controllers, matching the two screens. Pure rules sit in files with no Nest imports, the same split as `slot-generation.ts` and `clinical-access.ts`. `DashboardsModule` exports `DoctorDayCache` and imports neither `AppointmentsModule` nor `MedicalRecordsModule`, so the invalidation calls do not form a cycle. `PrismaModule` and `RedisModule` are already global. No Prisma migration.

## Complexity Tracking

No constitution violations. Timezone aggregation goes through Prisma `$queryRaw` because Prisma's query API cannot express `AT TIME ZONE`. Loading a year of appointment rows into the API process was rejected: it would miss the 3-second year-review target. The tagged template is parameterized. It does not concatenate caller input into SQL.
