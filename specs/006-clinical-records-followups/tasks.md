---

description: "Task list for Clinical Records, Prescriptions & Follow-ups"
---

# Tasks: Clinical Records, Prescriptions & Follow-ups

**Input**: Design documents from `/specs/006-clinical-records-followups/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/)

**Tests**: Test tasks are **mandatory** for this feature. Constitution IV (Test-First Development) is marked NON-NEGOTIABLE, so every pure module gets a red-first unit spec and every infrastructure-dependent guarantee gets a Testcontainers integration spec.

**Organization**: Tasks are grouped by user story so each can be implemented, tested, and demonstrated independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (US1–US4)
- Every task names the exact file it touches

## Path Conventions

Single-project NestJS monolith. Source in `src/`, tests in `test/unit/` and `test/integration/`, schema in `prisma/`. Routes are served under the global `api/v1` prefix.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the one new dependency and the configuration this feature needs

- [X] T001 Install `@nestjs/schedule` as a runtime dependency via `npm install @nestjs/schedule` and verify it appears in `package.json`
- [X] T002 Register `ScheduleModule.forRoot()` in `src/app.module.ts` imports
- [X] T003 [P] Add the four clinical config variables to `src/config/env.schema.ts`: `MEDICAL_RECORD_CREATION_DEADLINE_HOURS` (default 72), `MEDICAL_RECORD_AMENDMENT_WINDOW_HOURS` (default 24), `FOLLOW_UP_REMINDER_LEAD_DAYS` (default 7), `CLINICAL_AUDIT_RETENTION_YEARS` (default 7), all `z.coerce.number().int().positive()`
- [X] T004 [P] Map the four new variables into `ApplicationConfiguration` in `src/config/configuration.ts` following the existing `APPOINTMENT_*` naming style
- [X] T005 [P] Create empty module directories `src/common/audit/`, `src/common/vitals/`, `src/modules/medical-records/dto/`, `src/modules/prescriptions/dto/`, `src/modules/follow-ups/dto/`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, cross-cutting audit infrastructure, and the shared access predicate that every user story depends on

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Database schema (one migration for all nine tables)

- [X] T006 Add the four new enums (`FollowUpStatus`, `PrescriptionStatus`, `FollowUpNotificationType`, `ClinicalAccessOutcome`) to `prisma/schema.prisma` per [data-model.md](./data-model.md)
- [X] T007 Add the `MedicalRecord`, `MedicalRecordRevision`, `MedicalRecordAddendum`, and `MedicalRecordLateEntryGrant` models to `prisma/schema.prisma` with all fields, relations, and indexes from data-model.md
- [X] T008 Add the `Prescription` and `PrescriptionItem` models to `prisma/schema.prisma`
- [X] T009 Add the `FollowUp` and `FollowUpNotification` models to `prisma/schema.prisma`
- [X] T010 Add the `ClinicalAccessAudit` model to `prisma/schema.prisma` with its three indexes
- [X] T011 Generate the migration with `npm run db:migrate:dev -- --name init_clinical_records`, producing `prisma/migrations/2026XXXXXXXXXX_init_clinical_records/migration.sql`
- [X] T012 Hand-write the nine vitals `CHECK` constraints into the generated `migration.sql` (eight range checks written `CHECK (col IS NULL OR col BETWEEN lo AND hi)` plus the systolic-greater-than-diastolic check), using the bounds table in data-model.md
- [X] T013 Hand-write `CHECK ("durationDays" > 0)` on `PrescriptionItem` and `CHECK ("timeframeDays" > 0)` on `FollowUp` into the generated `migration.sql`
- [X] T014 Hand-write the two partial unique indexes into the generated `migration.sql`: `FollowUp("recordId") WHERE status = 'PENDING'` and `FollowUpNotification("followUpId") WHERE type = 'DUE_REMINDER'`
- [X] T015 Apply the migration and regenerate the client with `npm run db:migrate` and `npx prisma generate`, then confirm `npm run typecheck` passes with the new model types

### Shared pure logic

- [X] T016 [P] Write failing unit spec `test/unit/clinical-access.spec.ts` covering the FR-008 to FR-012 read matrix: patient self, treating doctor, untreating doctor, administrator, receptionist non-clinical, and cross-patient refusal
- [X] T017 Implement `src/modules/medical-records/clinical-access.ts` exporting `canReadClinicalContent(subject, target)` and `receptionistViewOnly(subject)` until T016 passes

### Clinical access auditing (cross-cutting)

- [X] T018 [P] Add `errors.clinicalAudit.unavailable` to all four i18n catalogs: `src/i18n/en/errors.json`, `src/i18n/ar/errors.json` (and confirm `test/unit/i18n-parity.spec.ts` still passes)
- [X] T019 [P] Create `src/common/audit/clinical-audit.decorator.ts` exporting `@AuditsClinicalAccess(resource)` and the `ClinicalAuditResource` union type
- [X] T020 [P] Create `src/common/audit/clinical-audit-context.ts` — a request-scoped holder exposing `setSubjectPatient(id)` and `subjectPatientId()`
- [X] T021 Create `src/common/audit/clinical-audit.service.ts` with an append-only `record(entry)` and a `ClinicalAuditUnavailableError` (503, `SERVICE_UNAVAILABLE`) so the feature fails closed per research Decision 5
- [X] T022 Create `src/common/audit/clinical-audit.interceptor.ts` implementing the six-step behavior in [contracts/internal-services.md](./contracts/internal-services.md): resolve requester and resource, resolve subject from route param, run handler, capture GRANTED or REFUSED, override subject from context if the service resolved it, skip only on granted patient self-read, write exactly one entry, re-throw the original error unchanged
- [X] T023 Create `src/common/audit/clinical-audit.module.ts` as a `@Global()` module exporting the service, context, and interceptor, and register it in `src/app.module.ts`
- [X] T024 [P] Write unit spec `test/unit/clinical-audit-interceptor.spec.ts` asserting the self-read exclusion applies only to granted outcomes and that a refused patient self-attempt on another patient still records

**Checkpoint**: Schema is live, auditing is wired, and the shared read predicate exists — user stories can now begin in parallel

---

## Phase 3: User Story 1 - Recording the clinical outcome of a visit (Priority: P1) 🎯 MVP

**Goal**: A doctor can record exactly one clinical record per visit, amend it within the window, and append addenda after it; administrators can authorize late entries.

**Independent Test**: Take an appointment a doctor has started, record a clinical entry as that doctor, read it back, amend it, and confirm the superseded version is retrievable — with no prescription or follow-up capability present.

### Tests for User Story 1 (write first, confirm they fail)

- [X] T025 [P] [US1] Write failing unit spec `test/unit/vital-ranges.spec.ts` covering each of the eight measurements at its lower bound, upper bound, just outside both, and absent, plus the inverted blood-pressure case
- [X] T026 [P] [US1] Write failing unit spec `test/unit/record-window.spec.ts` covering `isWithinCreationDeadline` and `isWithinAmendmentWindow` at, just inside, and just outside their boundaries
- [X] T027 [P] [US1] Write failing integration spec `test/integration/medical-records.integration.spec.ts` covering create on an `IN_PROGRESS` visit, rejection on `SCHEDULED`/`CANCELLED`/`NO_SHOW`, the one-record-per-visit conflict, missing chief complaint, an out-of-range vital, an unknown vitals property, and a non-assigned doctor
- [X] T028 [P] [US1] Write failing integration spec `test/integration/medical-record-amendments.integration.spec.ts` covering in-window amendment with revision capture, out-of-window rejection pointing at the addendum route, addendum append, and the SC-005 replay of three amendments reconstructing four versions
- [X] T029 [P] [US1] Write failing integration spec `test/integration/late-entry-grants.integration.spec.ts` covering admin grant issue, doctor consumption marking the record `lateEntry: true`, duplicate grant conflict, and the not-required rejection inside the deadline

### Implementation for User Story 1

- [X] T030 [P] [US1] Implement `src/common/vitals/vital-ranges.ts` exporting the `VITAL_RANGES` constant table and `isWithinRange(measurement, value)` until T025 passes; the bounds must match the migration's `CHECK` constraints exactly
- [X] T031 [P] [US1] Implement `src/modules/medical-records/record-window.ts` exporting `isWithinCreationDeadline(visitEnd, now, hours)` and `isWithinAmendmentWindow(createdAt, now, hours)` until T026 passes
- [X] T032 [P] [US1] Create `src/modules/medical-records/errors.ts` with the `MedicalRecordsDomainError` base and the nine concrete errors listed in [contracts/i18n-keys.md](./contracts/i18n-keys.md), each carrying `i18nKey`, `httpStatus`, and `errorCategory`
- [X] T033 [P] [US1] Add the `errors.medicalRecords.*` and `validation.medicalRecords.*` / `validation.vitals.*` keys to `src/i18n/en/errors.json`, `src/i18n/ar/errors.json`, `src/i18n/en/validation.json`, and `src/i18n/ar/validation.json`
- [X] T034 [P] [US1] Create `src/modules/medical-records/dto/vitals.dto.ts` with the eight optional measurements, each range-validated against `VITAL_RANGES`, plus the inverted blood-pressure check
- [X] T035 [US1] Create `src/modules/medical-records/dto/create-medical-record.dto.ts` (required `appointmentId` and `chiefComplaint`, optional `diagnosis`, `clinicalNotes`, nested `vitals`) and `dto/amend-medical-record.dto.ts` (all fields optional, empty body rejected)
- [X] T036 [P] [US1] Create `src/modules/medical-records/dto/create-addendum.dto.ts` and `dto/create-late-entry-grant.dto.ts`
- [X] T037 [US1] Implement `src/modules/medical-records/medical-record-revisions.service.ts` with `recordRevision(tx, previous, amendedById)` assigning the next `revisionNumber`, and `appendAddendum(tx, entry)` — both requiring a transaction client
- [X] T038 [US1] Implement `src/modules/medical-records/late-entry.service.ts` with grant issue and single-use consumption inside the caller's transaction
- [X] T039 [US1] Implement `src/modules/medical-records/medical-records.service.ts` with `create`, `amend`, `appendAddendum`, and `getById`, wrapping every multi-row write in `prisma.runInTransaction` and exporting a `MedicalRecordView` mapper that renders `visitDate` in the clinic timezone and absent vitals as `null`
- [X] T040 [US1] Implement `src/modules/medical-records/medical-records.controller.ts` with `POST /medical-records`, `PATCH /medical-records/:recordId`, `POST /medical-records/:recordId/addenda`, `GET /medical-records/:recordId`, and `GET /medical-records/:recordId/revisions` per [contracts/medical-records-http-api.md](./contracts/medical-records-http-api.md), applying `@Roles('DOCTOR')` where required and `@AuditsClinicalAccess('MEDICAL_RECORD')` on both read routes
- [X] T041 [US1] Implement `src/modules/medical-records/late-entry.controller.ts` with `POST /appointments/:appointmentId/late-entry-grant` restricted to `@Roles('ADMIN')`
- [X] T042 [US1] Create `src/modules/medical-records/medical-records.module.ts` wiring the controllers and services, exporting `MedicalRecordsService`, and register it in `src/app.module.ts`
- [X] T043 [US1] Write integration spec `test/integration/clinical-constraints.integration.spec.ts` asserting the database rejects a direct `UPDATE` setting `pulseBpm = 900` and a direct duplicate `MedicalRecord` insert on the same `appointmentId`, bypassing the service layer entirely

**Checkpoint**: A doctor can fully document a visit and correct it; records are readable by their patient. Independently demonstrable.

---

## Phase 4: User Story 2 - Reading a patient's medical history (Priority: P1)

**Goal**: Patients read their own complete history, treating doctors and administrators read it too, receptionists get non-clinical facts only, and everyone else is refused without learning anything.

**Independent Test**: Seed visits for two patients, then request each actor's view and confirm the access matrix holds exactly, including the receptionist's redacted payload and 404 non-disclosure.

### Tests for User Story 2 (write first, confirm they fail)

- [X] T044 [P] [US2] Write failing integration spec `test/integration/medical-history-access.integration.spec.ts` covering the full SC-001 matrix from [quickstart.md](./quickstart.md) scenario 3: patient self, cross-patient 404, treating doctor, untreating doctor 404, administrator, and receptionist
- [X] T045 [P] [US2] Extend `test/integration/medical-history-access.integration.spec.ts` with the receptionist redaction assertion — `chiefComplaint`, `diagnosis`, `clinicalNotes`, `vitals`, and `prescriptions` must be **absent from the payload**, not merely null
- [X] T046 [P] [US2] Write failing integration spec `test/integration/medical-history-paging.integration.spec.ts` covering default page size 20, most-recent-first ordering, reported total, `pageSize=101` rejected rather than clamped, and an empty history returning `200` with `total: 0`
- [X] T047 [P] [US2] Write failing integration spec `test/integration/clinical-audit.integration.spec.ts` covering SC-011 for history and record reads: zero entries for a granted patient self-read, exactly one `REFUSED` entry for a cross-patient attempt, exactly one `GRANTED` entry for a treating doctor, and exactly one entry (never several) for a multi-query history page

### Implementation for User Story 2

- [X] T048 [P] [US2] Create `src/modules/medical-records/dto/list-medical-history.query-dto.ts` extending the existing `PaginationQueryDto`
- [X] T049 [US2] Implement `src/modules/medical-records/medical-history.service.ts` with a `list` method returning `Page<MedicalHistoryEntryView>`, using `toSkipTake` and `buildPage`, ordering by `createdAt` descending, and including each visit's prescriptions summary
- [X] T050 [US2] Add the treating-doctor predicate to `src/modules/medical-records/medical-history.service.ts` as an indexed `EXISTS` query against `Appointment` for a non-cancelled pairing, per research Decision 7
- [X] T051 [US2] Add the receptionist non-clinical projection to `src/modules/medical-records/medical-history.service.ts`, returning a distinct view type that omits clinical fields entirely rather than nulling them (FR-011)
- [X] T052 [US2] Implement `src/modules/medical-records/medical-history.controller.ts` with `GET /patients/:patientId/medical-history`, applying `@AuditsClinicalAccess('MEDICAL_HISTORY')` and calling `ClinicalAuditContext.setSubjectPatient` once the subject resolves
- [X] T053 [US2] Register the history controller and service in `src/modules/medical-records/medical-records.module.ts`
- [X] T054 [US2] Add `errors.medicalRecords.history_not_found` to `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`

**Checkpoint**: The confidentiality boundary — this feature's highest-risk surface — is closed and proven by the access matrix.

---

## Phase 5: User Story 3 - Issuing a prescription for a visit (Priority: P2)

**Goal**: A doctor issues a medication order against a record they authored; the patient, treating doctors, administrators, and reception can read it; the issuing doctor or an administrator can cancel it with a reason.

**Independent Test**: Against an existing clinical record, issue a two-item prescription and read it back as the patient, the doctor, and a receptionist; then confirm every invalid payload leaves no medication items behind.

### Tests for User Story 3 (write first, confirm they fail)

- [X] T055 [P] [US3] Write failing integration spec `test/integration/prescriptions.integration.spec.ts` covering successful two-item issue, read-back by patient, issuing doctor, treating doctor, administrator, and assigned receptionist, plus 404 for everyone else
- [X] T056 [P] [US3] Write failing integration spec `test/integration/prescription-atomicity.integration.spec.ts` covering SC-006: empty `items`, an item with `durationDays: 0`, an item missing `dosage`, and a valid item followed by an invalid one — each asserting **zero** `PrescriptionItem` rows exist afterwards by querying the database directly
- [X] T057 [P] [US3] Write failing integration spec `test/integration/prescription-cancellation.integration.spec.ts` covering cancel with reason, the cancelled prescription remaining fully readable with all items, missing-reason rejection, double-cancel conflict, and a non-issuing doctor refused

### Implementation for User Story 3

- [X] T058 [P] [US3] Create `src/modules/prescriptions/errors.ts` with `PrescriptionNotFoundError`, `PrescriptionRecordNotFoundError`, and `PrescriptionAlreadyCancelledError`
- [X] T059 [P] [US3] Add the `errors.prescriptions.*` and `validation.prescriptions.*` keys to all four i18n catalog files
- [X] T060 [P] [US3] Create `src/modules/prescriptions/dto/prescription-item.dto.ts` requiring `medicationName`, `dosage`, `frequency`, and a positive integer `durationDays`, with optional `instructions`
- [X] T061 [US3] Create `src/modules/prescriptions/dto/issue-prescription.dto.ts` using `@ArrayMinSize(1)` and `@ValidateNested({ each: true })` with `@Type(() => PrescriptionItemDto)`, plus `dto/cancel-prescription.dto.ts` requiring a reason
- [X] T062 [US3] Implement `src/modules/prescriptions/prescriptions.service.ts` with `issue` as a single nested-write inside `runInTransaction` assigning item `position` values, plus `getById`, `listForRecord`, and `cancel`
- [X] T063 [US3] Add prescription read scoping to `src/modules/prescriptions/prescriptions.service.ts`, reusing `canReadClinicalContent` but granting assigned receptionists full access per FR-019 — deliberately different from the history rule in FR-011
- [X] T064 [US3] Implement `src/modules/prescriptions/prescriptions.controller.ts` with `POST /medical-records/:recordId/prescriptions`, `GET /prescriptions/:prescriptionId`, `GET /medical-records/:recordId/prescriptions`, and `PATCH /prescriptions/:prescriptionId/cancel` per [contracts/prescriptions-http-api.md](./contracts/prescriptions-http-api.md), applying `@AuditsClinicalAccess('PRESCRIPTION')` on both read routes
- [X] T065 [US3] Create `src/modules/prescriptions/prescriptions.module.ts` and register it in `src/app.module.ts`
- [X] T066 [US3] Extend `src/modules/medical-records/medical-history.service.ts` so each history entry carries its prescriptions summary (FR-008), and update `test/integration/medical-history-paging.integration.spec.ts` accordingly
- [X] T067 [US3] Extend `test/integration/clinical-audit.integration.spec.ts` with the prescription cases: exactly one `GRANTED` entry for a receptionist read, zero for a patient reading their own

**Checkpoint**: Prescribing works end to end and is provably all-or-nothing.

---

## Phase 6: User Story 4 - Flagging and fulfilling a follow-up (Priority: P3)

**Goal**: A doctor flags that a patient should return; reception works the pending queue; linking an appointment closes it out; due reminders fire before the recommended date.

**Independent Test**: Flag a follow-up on a completed visit, confirm it appears in the pending queue with its recommended date, link a booked appointment, and confirm it leaves the queue.

### Tests for User Story 4 (write first, confirm they fail)

- [X] T068 [P] [US4] Write failing unit spec `test/unit/follow-up-transitions.spec.ts` asserting the full 3×3 matrix from data-model.md — only `PENDING→SCHEDULED`, `PENDING→CANCELLED`, and `SCHEDULED→PENDING` are legal (SC-009)
- [X] T069 [P] [US4] Write failing unit spec `test/unit/follow-up-schedule.spec.ts` covering `recommendedDateFor`, `isDueForReminder` at and around the lead-time boundary, and `isOverdue`
- [X] T070 [P] [US4] Write failing integration spec `test/integration/follow-ups.integration.spec.ts` covering flag creation, the duplicate-open conflict, invalid timeframes, queue scoping per role, patient `403` on the queue, and overdue entries still appearing
- [X] T071 [P] [US4] Write failing integration spec `test/integration/follow-up-linking.integration.spec.ts` covering receptionist link, patient self-link, patient substitution `403`, staff substitution with reason, non-pending link conflict, patient mismatch, and the FR-029 revert when the linked appointment is cancelled
- [X] T072 [P] [US4] Write failing integration spec `test/integration/follow-up-reminders.integration.spec.ts` covering SC-012 by calling `emitDueReminders(now)` with an explicit clock: one reminder emitted, a second call emitting nothing, scheduled and cancelled follow-ups emitting nothing, a re-pended follow-up emitting nothing further, and two concurrent calls via `Promise.all` producing exactly one reminder
- [X] T073 [P] [US4] Write failing integration spec asserting the database rejects a direct duplicate `DUE_REMINDER` insert and a direct second `PENDING` `FollowUp` insert for the same record, in `test/integration/clinical-constraints.integration.spec.ts`

### Implementation for User Story 4

- [X] T074 [P] [US4] Implement `src/modules/follow-ups/follow-up-transitions.ts` exporting `FOLLOW_UP_TRANSITIONS` typed `Readonly<Record<FollowUpStatus, readonly FollowUpStatus[]>>` and `canTransition(from, to)` until T068 passes
- [X] T075 [P] [US4] Implement `src/modules/follow-ups/follow-up-schedule.ts` exporting `recommendedDateFor`, `isDueForReminder`, and `isOverdue` until T069 passes, using `clinic-time.ts` for timezone rendering
- [X] T076 [P] [US4] Create `src/modules/follow-ups/errors.ts` with the eight concrete errors listed in [contracts/i18n-keys.md](./contracts/i18n-keys.md)
- [X] T077 [P] [US4] Add the `errors.followUps.*` and `validation.followUps.*` keys to all four i18n catalog files
- [X] T078 [P] [US4] Create `src/modules/follow-ups/dto/flag-follow-up.dto.ts`, `dto/link-follow-up.dto.ts`, `dto/dismiss-follow-up.dto.ts`, and `dto/pending-follow-ups.query-dto.ts` extending `PaginationQueryDto`
- [X] T079 [US4] Implement `src/modules/follow-ups/follow-up-notifications.service.ts` with an append-only `record(tx, entry)` requiring a transaction client
- [X] T080 [US4] Implement `src/modules/follow-ups/follow-ups.service.ts` with `flag`, `listPending` (role-scoped, ordered by recommended date, flagging overdue entries), `getById`, and `dismiss` — each writing its notification in the same transaction
- [X] T081 [US4] Implement `src/modules/follow-ups/follow-up-link.service.ts` with `link(followUpId, appointmentId, actor, substitutionReason?)` and `releaseForCancelledAppointment(tx, appointmentId)`, reading appointment facts through `PrismaService` directly so no cycle with `AppointmentsModule` is created (research Decision 4)
- [X] T082 [US4] Implement `src/modules/follow-ups/follow-up-reminder.service.ts` with `emitDueReminders(now: Date)` taking `now` as a parameter, relying on the partial unique index for at-most-once and swallowing the resulting conflict
- [X] T083 [US4] Implement `src/modules/follow-ups/follow-up-reminder.scheduler.ts` as a thin `@Cron` wrapper whose entire body calls `emitDueReminders(new Date())` every 5 minutes
- [X] T084 [US4] Implement `src/modules/follow-ups/follow-ups.controller.ts` with `POST /medical-records/:recordId/follow-up`, `GET /follow-ups/pending`, `POST /follow-ups/:followUpId/link`, `PATCH /follow-ups/:followUpId/dismiss`, and `GET /follow-ups/:followUpId` per [contracts/follow-ups-http-api.md](./contracts/follow-ups-http-api.md), restricting dismissal to the recommending doctor and administrators and applying `@AuditsClinicalAccess('FOLLOW_UP')` on the single read
- [X] T085 [US4] Create `src/modules/follow-ups/follow-ups.module.ts` exporting `FollowUpLinkService`, and register it in `src/app.module.ts`
- [X] T086 [US4] Import `FollowUpsModule` into `src/modules/appointments/appointments.module.ts` and call `followUpLink.releaseForCancelledAppointment(tx, id)` inside the existing cancellation transaction in `src/modules/appointments/appointments.service.ts` (FR-029)
- [X] T087 [US4] Extend `test/integration/clinical-audit.integration.spec.ts` with the follow-up read cases

**Checkpoint**: All four user stories are independently functional.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T088 [P] Verify every new message key exists in all four catalogs by running `npm test` and confirming `test/unit/i18n-parity.spec.ts` passes; review the Arabic clinical terminology for consistency per the notes in [contracts/i18n-keys.md](./contracts/i18n-keys.md)
- [X] T089 [P] Add a unit assertion to `test/unit/vital-ranges.spec.ts` that the `VITAL_RANGES` table matches the bounds documented in data-model.md, so the table and the migration's `CHECK` constraints cannot drift
- [X] T090 [P] Write integration spec `test/integration/clinical-audit-failure.integration.spec.ts` asserting a clinical read answers `503 clinicalAudit.unavailable` when the audit write fails, confirming the fail-closed posture of research Decision 5
- [X] T091 Seed a patient with five years of visits and confirm every history page returns under 3 seconds (SC-004), and that prescription retrieval stays under 3 seconds (SC-007)
- [X] T092 Run `EXPLAIN ANALYZE` on the history and pending-queue queries and confirm they use the `(patientId, createdAt DESC)` and `(clinicId, status, recommendedDate)` indexes rather than sequential scans
- [X] T093 [P] Audit the codebase for any update or delete path against `MedicalRecordRevision`, `MedicalRecordAddendum`, `FollowUpNotification`, or `ClinicalAccessAudit` and confirm none exists
- [X] T094 Run the full gate: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run test:integration`, all green
- [X] T095 Walk every scenario in [quickstart.md](./quickstart.md) end to end, including the direct-to-database constraint checks in scenario 8 and the Arabic spot-check in scenario 9

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: No dependencies — start immediately
- **Foundational (Phase 2)**: Depends on Setup — **blocks all user stories**
- **User Stories (Phases 3–6)**: All depend on Foundational; can then proceed in parallel or in priority order
- **Polish (Phase 7)**: Depends on all desired stories being complete

### User story dependencies

- **US1 (P1)**: Depends only on Foundational. No dependencies on other stories.
- **US2 (P1)**: Depends on Foundational. Reads records created by US1, but its access matrix can be tested against directly-seeded records, so it is independently testable.
- **US3 (P2)**: Depends on Foundational and on US1's records existing to attach prescriptions to. T066 touches a US2 file, so run it after US2 if both are in flight.
- **US4 (P3)**: Depends on Foundational and on US1's records existing to flag follow-ups against. T086 is the only task touching the shipped `appointments` module.

### Within each story

- Tests are written first and must fail before implementation begins (Constitution IV)
- Pure modules before services, services before controllers, controllers before module registration
- Database constraints are verified by direct SQL, never only through the service layer

### Sequencing constraints worth noting

- T011 through T015 are strictly sequential — the migration must be generated, hand-edited, then applied
- T012–T014 hand-edit the same `migration.sql`, so they cannot be parallelized despite being separate concerns
- T030 (`vital-ranges.ts`) must agree with T012's `CHECK` bounds; T089 exists to enforce that
- T086 is the only task modifying existing production code and should be reviewed with extra care

---

## Parallel Execution Examples

**Foundational schema work** (T006–T010 all edit `prisma/schema.prisma`, so they are sequential; the audit tasks are not):

```bash
Task: "Create clinical-audit.decorator.ts in src/common/audit/"
Task: "Create clinical-audit-context.ts in src/common/audit/"
Task: "Add errors.clinicalAudit.unavailable to the four i18n catalogs"
```

**User Story 1 tests** (all different files, write together, all should fail):

```bash
Task: "Write failing unit spec test/unit/vital-ranges.spec.ts"
Task: "Write failing unit spec test/unit/record-window.spec.ts"
Task: "Write failing integration spec test/integration/medical-records.integration.spec.ts"
Task: "Write failing integration spec test/integration/medical-record-amendments.integration.spec.ts"
Task: "Write failing integration spec test/integration/late-entry-grants.integration.spec.ts"
```

**User Story 4 pure modules** (independent files):

```bash
Task: "Implement src/modules/follow-ups/follow-up-transitions.ts"
Task: "Implement src/modules/follow-ups/follow-up-schedule.ts"
Task: "Create src/modules/follow-ups/errors.ts"
Task: "Add errors.followUps.* keys to the four i18n catalogs"
```

---

## Implementation Strategy

### MVP scope

**Phase 1 + Phase 2 + Phase 3 (US1)** — 43 tasks. This delivers a doctor who can fully document a visit, correct it within the window, append addenda afterwards, and have administrators authorize late entries, with the patient able to read their own record. It is a coherent, demonstrable increment on its own.

Adding **Phase 4 (US2)** brings the total to 54 tasks and closes the confidentiality boundary properly. Given that FR-011, FR-012, and SC-001 are the highest-risk requirements in this feature, shipping US1 without US2 to any environment holding real patient data is not advisable — treat US1+US2 as the practical release unit even though US1 alone is technically demonstrable.

### Incremental delivery

1. Setup + Foundational → schema live, auditing wired
2. US1 → doctors can document visits → demo
3. US2 → history readable with the access matrix enforced → **first safe release**
4. US3 → prescribing → demo
5. US4 → follow-up queue and reminders → demo

### Parallel team strategy

After Foundational completes, US1 and US2 can proceed simultaneously since they share only `medical-records.module.ts`. US3 and US4 both depend on records existing but not on each other, so a third and fourth developer can start once US1's service layer lands.

---

## Notes

- 95 tasks total: 5 setup, 19 foundational, 19 for US1, 11 for US2, 13 for US3, 20 for US4, 8 polish
- 45 tasks are marked `[P]` as safely parallelizable
- Every task names an exact file path
- Verify each test fails before implementing against it — a test that passes immediately is testing nothing
- Commit after each task or logical group
