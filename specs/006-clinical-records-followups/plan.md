# Implementation Plan: Clinical Records, Prescriptions & Follow-ups

**Branch**: `006-clinical-records-followups` | **Date**: 2026-08-27 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/006-clinical-records-followups/spec.md`

## Summary

Deliver Phase 3 of the roadmap (PLAN.md SPEC-030/031/032) as three cooperating modules on the existing NestJS monolith — `medical-records` (clinical records, amendments, addenda, and the patient history read), `prescriptions` (medication orders against a record), and `follow-ups` (recommendation queue, appointment linking, and the notification outbox) — plus one cross-cutting `clinical-audit` concern.

Three technical decisions carry the most weight. **Vitals become eight typed nullable columns with database `CHECK` constraints** rather than the `jsonb` blob PLAN.md originally sketched, because the clarification session closed the measurement set and Constitution II wants range validation enforced by the database; this is the plan's one deliberate deviation from the roadmap and is justified in [research.md](./research.md), Decision 1. **Due reminders arrive via `@nestjs/schedule` writing to a durable outbox table**, where at-most-once emission (FR-031b) is guaranteed by a partial unique index rather than by an application flag — the same "let the database arbitrate" reasoning that put a partial unique index behind Phase 2's single-occupancy guarantee. **Clinical access auditing runs as an interceptor, not as scattered service calls**, because SC-011 demands exactly one entry per access *including refusals*, and refusals are precisely the paths that throw.

The confidentiality boundary is the feature's highest-risk surface, and it reuses Phase 2's proven shape: unauthorized reads answer 404 rather than 403 so they disclose nothing, while pure role denials stay 403. Everything else builds on primitives already in the repo — the global `JwtAuthGuard` → `RolesGuard` pipeline, `@Roles()` metadata, `@CurrentAuth()`, the `LocalizedDomainError` contract consumed by `HttpExceptionFilter`, `PrismaService.runInTransaction`, `Page<T>` pagination, and the EN/AR catalogs gated by `test/unit/i18n-parity.spec.ts`.

## Technical Context

**Language/Version**: TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`, zero implicit `any`) on Node.js 24 LTS (`>=24.0.0 <25.0.0`)

**Primary Dependencies**: NestJS 11.2.1, Prisma 7.9.1 / `@prisma/client` 7.9.1, `nestjs-i18n` 10.8.5, `class-validator` 0.15.1 + `class-transformer` 0.5.1, `luxon` (via the existing `clinic-time.ts` boundary), plus one new runtime dependency: `@nestjs/schedule` for the due-reminder scan (see [research.md](./research.md), Decision 3). Redis is not used by this feature.

**Storage**: PostgreSQL 16 via Prisma as sole system of record — 8 new models and 4 new enums in one migration, containing Prisma-generated DDL plus hand-written `CHECK` constraints for the eight vital-sign ranges and one partial unique index for at-most-once reminder emission.

**Testing**: Jest 30 unit project (`npm test`) + Supertest 7 / Testcontainers 11 integration project (`npm run test:integration`) against real `postgres:16`; Red-Green-Refactor mandatory (Constitution IV). Time-dependent behavior is tested by passing an explicit `now` rather than by waiting.

**Target Platform**: Linux containers; API served under the `api/v1` global prefix

**Performance Goals**: Any medical-history page under 3 s for a patient with 5 years of visits (SC-004); prescription retrieval under 3 s (SC-007); a flagged follow-up appears in the pending queue within 1 s (SC-008)

**Constraints**: Zero cross-patient or unrelated-doctor reads succeed (SC-001), enforced by 404 non-disclosure; exactly one audit entry per auditable access with patient self-reads excluded (SC-011), enforced by interceptor rather than convention; no partially-stored prescription under any invalid input (SC-006); at most one due reminder per follow-up (FR-031b), enforced by partial unique index; every user-facing message keyed in EN and AR (Constitution V); page size hard-capped at 100 with over-cap requests rejected rather than clamped (FR-013)

**Scale/Scope**: Single-region practice; tens of clinics, hundreds of doctors, low-thousands of appointments per day, with clinical history accumulating over years. Roughly 35 new source files across 4 modules and 9 new test suites; no changes to auth, users, health, clinics, or scheduling, and only one small extension to `appointments`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|-----------|-----------|--------|
| I. Strict Type Safety | All new enums (`FollowUpStatus`, `PrescriptionStatus`, `MedicalRecordEventType`, `FollowUpNotificationType`) come from the Prisma client, so DTOs, the follow-up transition table, and access predicates share one source of truth. The transition table is typed `Readonly<Record<FollowUpStatus, readonly FollowUpStatus[]>>`, making an unhandled state a compile error. The eight vitals are individually typed nullable fields rather than `Prisma.JsonValue`, so strict-mode guarantees reach every measurement (Decision 1). No `any` planned. | PASS |
| II. Relational Data Integrity | Vital-sign ranges are database `CHECK` constraints, not application-only validation. At-most-once reminder emission is a partial unique index, not a flag. One-record-per-appointment is a unique constraint. Single-use late-entry authorization is a unique constraint on `appointmentId`. Every multi-row write — record plus revision, prescription plus items, follow-up transition plus notification, appointment cancellation plus follow-up release — runs inside `PrismaService.runInTransaction`. Redis holds nothing for this feature. | PASS |
| III. Validation at the Boundary | Every endpoint takes a typed DTO validated by the global `I18nValidationPipe` (`whitelist: true` already rejects unknown properties, which is how FR-005b's "no measurements outside the fixed set" is enforced at the boundary). The prescription item array uses `@ValidateNested({ each: true })` + `@ArrayMinSize(1)`, so FR-017's all-or-nothing rejection happens before the service runs. Query DTOs extend the existing `PaginationQueryDto`. | PASS |
| IV. Test-First Development (NON-NEGOTIABLE) | Pure logic — the follow-up transition table, vitals range predicates, the creation-deadline and amendment-window clocks, reminder due-date arithmetic, and clinical access predicates — is extracted into dependency-free files with red-first unit specs needing no Nest context. Every guarantee resting on real infrastructure — the `CHECK` constraints, the partial unique index under concurrent scans, transaction rollback on prescription failure, audit completeness across refusal paths — runs against Testcontainers PostgreSQL, never mocks, reusing `startInfrastructure()` and `createIntegrationApp()`. | PASS |
| V. Localization First (EN & AR) | Roughly 25 new keys land under new `errors.medicalRecords`, `errors.prescriptions`, and `errors.followUps` namespaces in both `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`, plus new `validation.*` field keys for vitals and prescription items. The existing `i18n-parity.spec.ts` fails the build on any locale gap. No hardcoded user-facing strings. | PASS |
| Normative Tech Stack | NestJS, PostgreSQL+Prisma, Redis+ioredis, nestjs-i18n, Jest+Supertest+Testcontainers — no substitutions. `@nestjs/schedule` is a first-party NestJS scheduling utility, additive rather than a replacement for any normative component (recorded in Complexity Tracking). | PASS |

**Gate result**: No violations. Two items are recorded in Complexity Tracking for transparency: one additive first-party dependency, and one documented deviation from PLAN.md's `jsonb` sketch. **Post-design re-check (after Phase 1): still clean** — the design introduced no new storage engine, no bypass of the pipe/guard/filter pipeline, no untyped metadata, no circular module dependency, and no integrity guarantee that rests on application code where the database could arbitrate.

## Project Structure

### Documentation (this feature)

```text
specs/006-clinical-records-followups/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── medical-records-http-api.md
│   ├── prescriptions-http-api.md
│   ├── follow-ups-http-api.md
│   ├── internal-services.md
│   └── i18n-keys.md
├── checklists/
│   └── requirements.md  # Spec quality checklist (passing 16/16)
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
prisma/
├── schema.prisma                                   # EXTENDED — 8 models, 4 enums (see data-model.md)
└── migrations/
    └── 2026XXXXXXXXXX_init_clinical_records/
        └── migration.sql                           # NEW — DDL + 8 vitals CHECKs + 1 partial unique index

src/
├── config/
│   ├── env.schema.ts                               # EXTENDED — 4 clinical env vars (Zod)
│   └── configuration.ts                            # EXTENDED — mapped into ApplicationConfiguration
├── common/
│   ├── audit/
│   │   ├── clinical-audit.interceptor.ts           # NEW — exactly-once audit (FR-034, SC-011)
│   │   ├── clinical-audit.decorator.ts             # NEW — @AuditsClinicalAccess(resource)
│   │   ├── clinical-audit.service.ts               # NEW — append-only writes
│   │   ├── clinical-audit-context.ts               # NEW — request-scoped subject stash
│   │   └── clinical-audit.module.ts                # NEW — global
│   └── vitals/
│       └── vital-ranges.ts                         # NEW — PURE range table, shared by DTO + migration
├── modules/
│   ├── medical-records/
│   │   ├── medical-records.module.ts               # NEW
│   │   ├── medical-records.controller.ts           # NEW — FR-001..007b
│   │   ├── medical-records.service.ts              # NEW — create, amend, append addendum
│   │   ├── medical-history.controller.ts           # NEW — FR-008..014
│   │   ├── medical-history.service.ts              # NEW — paginated history + receptionist view
│   │   ├── late-entry.controller.ts                # NEW — FR-002a admin grant
│   │   ├── late-entry.service.ts                   # NEW — single-use grants
│   │   ├── medical-record-revisions.service.ts     # NEW — append-only revisions + addenda
│   │   ├── record-window.ts                        # NEW — PURE deadline/window clocks (FR-002a/006)
│   │   ├── clinical-access.ts                      # NEW — PURE read predicates (FR-008..012)
│   │   ├── errors.ts                               # NEW — localized domain errors
│   │   └── dto/                                    # create/amend record, addendum, vitals, history query
│   ├── prescriptions/
│   │   ├── prescriptions.module.ts                 # NEW
│   │   ├── prescriptions.controller.ts             # NEW — FR-015..021
│   │   ├── prescriptions.service.ts                # NEW — atomic issue, read, cancel
│   │   ├── errors.ts                               # NEW
│   │   └── dto/                                    # issue prescription, item, cancel
│   └── follow-ups/
│       ├── follow-ups.module.ts                    # NEW
│       ├── follow-ups.controller.ts                # NEW — FR-022..030
│       ├── follow-ups.service.ts                   # NEW — flag, queue, dismiss
│       ├── follow-up-link.service.ts               # NEW — link + release (FR-028..029), exported
│       ├── follow-up-reminder.service.ts           # NEW — emitDueReminders(now) (FR-031a/b)
│       ├── follow-up-reminder.scheduler.ts         # NEW — thin @Cron wrapper only
│       ├── follow-up-notifications.service.ts      # NEW — append-only outbox (FR-031c)
│       ├── follow-up-transitions.ts                # NEW — PURE state table (FR-025)
│       ├── follow-up-schedule.ts                   # NEW — PURE date/lead-time arithmetic
│       ├── errors.ts                               # NEW
│       └── dto/                                    # flag, link, dismiss, pending queue query
├── modules/appointments/
│   └── appointments.service.ts                     # EXTENDED — release follow-up on cancel (FR-029)
├── i18n/
│   ├── en/{errors,validation}.json                 # EXTENDED
│   └── ar/{errors,validation}.json                 # EXTENDED
└── app.module.ts                                   # EXTENDED — register 4 new modules + ScheduleModule

test/
├── unit/
│   ├── follow-up-transitions.spec.ts               # NEW (red first) — full 3x3 matrix, FR-025
│   ├── follow-up-schedule.spec.ts                  # NEW (red first) — recommended date, lead time
│   ├── record-window.spec.ts                       # NEW (red first) — FR-002a deadline, FR-006 window
│   ├── vital-ranges.spec.ts                        # NEW (red first) — FR-005a boundaries
│   └── clinical-access.spec.ts                     # NEW (red first) — FR-008..012 predicates
└── integration/
    ├── medical-records.integration.spec.ts         # NEW — create rules, one-per-visit, late entry
    ├── medical-record-amendments.integration.spec.ts # NEW — window, revisions, addenda, SC-005
    ├── medical-history-access.integration.spec.ts  # NEW — SC-001 matrix, 404 non-disclosure, paging
    ├── prescriptions.integration.spec.ts           # NEW — atomicity SC-006, read scope, cancel
    ├── follow-ups.integration.spec.ts              # NEW — flag, queue, link, dismiss, FR-029 revert
    ├── follow-up-reminders.integration.spec.ts     # NEW — SC-012, at-most-once under concurrency
    └── clinical-audit.integration.spec.ts          # NEW — SC-011 exactly-once incl. refusals
```

**Structure Decision**: Single-project layout continuing the existing NestJS modular monolith — no new top-level directories. The feature splits into three modules along the spec's own seams (the clinical record, what was prescribed, what happens next) rather than one large module, because each has a distinct authorization rule and lifecycle, and because `follow-ups` must be importable by `appointments` while the other two need not be.

Auditing lives in `src/common/audit/` rather than in a feature module because it is cross-cutting infrastructure applied by decorator, sitting beside the existing `common/guards/` and `common/filters/` for the same reason those do. The shared vitals range table sits in `src/common/vitals/` because it is consumed by both the DTO validators and the migration's `CHECK` constraints and must not drift between them.

Pure decision logic is deliberately extracted into dependency-free files (`follow-up-transitions.ts`, `follow-up-schedule.ts`, `record-window.ts`, `vital-ranges.ts`, `clinical-access.ts`) so Constitution IV's red-first unit specs need no Nest context — exactly the pattern `appointment-transitions.ts` and `slot-generation.ts` established in Phase 2. Time-dependent services take `now` as a parameter for the same reason.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| New runtime dependency `@nestjs/schedule` | FR-031a requires an emission triggered by the passage of time, not by a request. The codebase has no scheduling mechanism today, and a reminder that only fires when someone happens to read the queue cannot satisfy "emitted a lead time before the recommended date" in any verifiable way. | Lazy emission on queue read silently skips reminders over a quiet weekend. A Redis-backed delayed queue (BullMQ) adds a broker and worker topology for a job that scans a small indexed table every few minutes, and Constitution II still requires the notification row to live in PostgreSQL, making the queue pure overhead. `pg_cron` pushes business logic into the database, outside the type system and the Jest suite. `@nestjs/schedule` is first-party NestJS and needs no infrastructure. |
| Deviation from PLAN.md: eight typed vitals columns instead of `vitalsJson` | The clarification session closed the vitals set to exactly eight measurements and FR-005b forbids any others, so the flexibility `jsonb` buys is unused — while Constitution II's requirement that integrity be enforced in the database argues for `CHECK` constraints, which `jsonb` cannot carry per-measurement. Typed columns also give Phase 4's diagram engine directly indexable trend data. | Keeping `jsonb` for roadmap fidelity would push all range validation into application code, weaken Constitution I at the boundary to `Prisma.JsonValue`, and force every reader to re-validate shape. `jsonb` remains the right choice for Phase 4's genuinely variable diagram payloads; this deviation is scoped to vitals only. |
| Eight hand-written `CHECK` constraints and one partial unique index inside a Prisma migration | Prisma's schema language expresses neither range checks nor partial (`WHERE type = 'DUE_REMINDER'`) unique indexes, and Constitution II requires the database to arbitrate both the plausible-range rule of FR-005a and the at-most-once rule of FR-031b. | A plain Prisma `@@unique([followUpId])` on the notification table would permit only one notification of any kind per follow-up, breaking FR-031's separate state-change events. Enforcing either rule solely in the service layer is exactly the application-level guarantee Constitution II rejects, and the at-most-once variant races under concurrent scans. |
