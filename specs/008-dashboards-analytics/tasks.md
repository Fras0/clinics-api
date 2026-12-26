---
description: "Task list for Dashboards & Clinic Analytics"
---

# Tasks: Dashboards & Clinic Analytics

**Input**: Design documents from `/specs/008-dashboards-analytics/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Test tasks are **mandatory** for this feature. Constitution IV (Test-First Development) is NON-NEGOTIABLE, and the plan names four red-first unit specs plus Testcontainers integration suites. Write each listed spec so it fails, then implement until it passes. Jest unit tests (`npm test`) never mock PostgreSQL. Integration tests (`npm run test:integration`) use real `postgres:16` and real `redis:7`. `CacheService` may be faked only in `test/unit/doctor-day-cache.spec.ts`.

**Organization**: Tasks are grouped by user story so each can be implemented, tested, and demonstrated independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (US1–US3)
- Every task names the exact file it touches

## Path Conventions

Single-project NestJS monolith. Source in `src/`, tests in `test/unit/` and `test/integration/`. Routes are served under the global `api/v1` prefix. No new table, enum, migration, or runtime package. Redis holds copies only and is not the system of record.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the module folder this feature needs. The monolith, Prisma client, Redis `CacheService`, and clinic-time helpers already exist.

- [X] T001 Create directories `src/modules/dashboards/` and `src/modules/dashboards/dto/` for the read-only dashboards module described in [plan.md](./plan.md)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Calendar-date rules, domain errors, and both locale catalogs. Every story's DTO or service depends on these.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T002 [P] Write failing unit spec `test/unit/dashboard-dates.spec.ts` for `isRealCalendarDate`, `inclusiveDayCount`, and `compareCalendarDates` in `src/modules/dashboards/dashboard-dates.ts`. `2026-02-31` is false. A real `YYYY-MM-DD` is true. `2024-01-01` through `2024-12-31` is 366. `2024-01-01` through `2025-01-01` is 367. `compareCalendarDates` is negative when the first date is earlier, zero when equal, and positive when the first is later. No timezone and no Nest or Prisma imports
- [X] T003 Implement `src/modules/dashboards/dashboard-dates.ts` exporting `isRealCalendarDate`, `inclusiveDayCount`, and `compareCalendarDates` until T002 passes. Civil dates only. No Luxon import and no Nest import
- [X] T004 [P] Create `src/modules/dashboards/errors.ts` with a `DashboardsDomainError` base and `RangeInvertedError` (400, `dashboards.range_inverted`, `VALIDATION_ERROR`), `RangeTooLongError` (400, `dashboards.range_too_long`, `VALIDATION_ERROR`), and `ClinicNotFoundError` (404, `dashboards.clinic_not_found`, `NOT_FOUND`), following `src/modules/prescriptions/errors.ts`. Constructor text is for logs. The filter resolves `errors.${i18nKey}`
- [X] T005 [P] Add `errors.dashboards.range_inverted`, `errors.dashboards.range_too_long`, and `errors.dashboards.clinic_not_found` to `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`, and add `validation.dashboards.date`, `validation.dashboards.start_date`, `validation.dashboards.end_date`, `validation.dashboards.clinic_id`, and `validation.dashboards.force_refresh` to `src/i18n/en/validation.json` and `src/i18n/ar/validation.json`. English copy is in [contracts/i18n-keys.md](./contracts/i18n-keys.md). Arabic values are translations in the same style as the neighboring catalogs. Reuse `auth.forbidden` for the wrong role. Do not add a new key for unknown query properties

**Checkpoint**: Date rules, domain errors, and both locales exist. No route is registered yet

---

## Phase 3: User Story 1 - Seeing the doctor's own day (Priority: P1) 🎯 MVP

**Goal**: A signed-in doctor reads their own day: the six visit counts, the two patient counts, the current visit, any other open visit, and the waiting queue. They can name a calendar date. Another role is refused. A recent copy may be reused for 60 seconds, and a visit change is visible on the next read. The body has no clinical content.

**Independent Test**: Give one doctor a known set of visits on one date, in every visit state, and confirm the counts, the current visit, and the waiting queue. A second doctor sees only their own visits. A receptionist, a patient, and an administrator are refused.

### Tests for User Story 1 (write first, confirm they fail)

- [X] T006 [P] [US1] Write failing unit spec `test/unit/dashboard-day.spec.ts` for `assembleDoctorDay` in `src/modules/dashboards/dashboard-day.ts`. Cover the spec day: 5 completed, 1 in progress, 4 scheduled, 1 cancelled, and 1 no-show produce `total` 12, `remaining` 4, `inProgress` 1, `completed` 5, `cancelled` 1, and `noShow` 1, and those six figures sum to `total`. Ten patients, six of whom have an in-progress or completed visit, produce `distinctPatients` 10 and `distinctPatientsSeen` 6. One patient with two visits counts once. The current visit is the in-progress visit with the earliest `startsAt`, or `null`. A second in-progress visit is `additionalOpenAppointments`, earliest start first, counts as in progress, and is not in the queue. `upcomingAppointments` lists only `SCHEDULED` visits, earliest start first. `awaitingStart` is true only when status is `SCHEDULED` and `startsAt <= now`. Completed, cancelled, and no-show visits affect counts only. When `requestedDate` is omitted, a visit counts only when `localCalendarDate(startsAt, clinic.timezone)` is that clinic's today, and a clinic is named when the doctor has a window on that weekday or a visit today. When `requestedDate` is set, that calendar date is applied at every clinic, including a future date of only scheduled visits and a past date of only finished visits. An empty day returns zeros, `currentAppointment: null`, and an empty queue, and names only clinics with a matching window. A Tuesday window and no visit at Clinic A, a Tuesday visit and no window at Clinic B, and neither at Clinic C names A and B and omits C. A deactivated clinic with a matching window is still named. Named clinics are ordered by `clinicName`, then `clinicId`. The view has no `chiefComplaint`, `diagnosis`, `clinicalNotes`, `vitals`, or prescription field. Pass `now` in. No Nest or Prisma imports. Assert `missingRecords` is `[]`, `stillOpenRecords` is `[]`, and `pastDeadlineCount` is 0; User Story 2 replaces those assertions in T017
- [X] T007 [P] [US1] Write failing unit spec `test/unit/doctor-day-cache.spec.ts` for `DoctorDayCache` in `src/modules/dashboards/doctor-day-cache.ts`. A missing generation reads as 0. `read` returns the stored view for scope `today` or `date:YYYY-MM-DD` at the current generation and `null` on a miss. `write` stores JSON that includes `generatedAt` with TTL 60 seconds under `dash:doctor:{doctorId}:v:{gen}:scope:{scope}`. `bump` calls `incrementBy` on `dash:doctor:{doctorId}:gen` and does not delete older copies. A store that throws `CacheStoreUnavailableError` makes `read` return `null` and makes `write` and `bump` resolve. Two doctors and two scopes never share a copy. Fake `CacheService` from `src/modules/redis/redis.service.ts`. Do not mock PostgreSQL
- [X] T008 [P] [US1] Write failing integration spec `test/integration/doctor-day.integration.spec.ts` against real Postgres and Redis, following the doctor-day section of [quickstart.md](./quickstart.md). `GET /api/v1/dashboards/doctor/daily?date=YYYY-MM-DD` as the seeded doctor returns the count fixture (`total` 12, `remaining` 4, `inProgress` 1, `completed` 5, `cancelled` 1, `noShow` 1, `distinctPatients` 10, `distinctPatientsSeen` 6). The in-progress visit is `currentAppointment`. The four scheduled visits are `upcomingAppointments` in start order. A scheduled visit whose start is already past has `awaitingStart: true`. Completed, cancelled, and no-show visits are absent from those lists. A receptionist, a patient, and an administrator receive `403` and `auth.forbidden`. A second doctor receives only their own visits. A `doctorId` query parameter receives `400`. Clinic naming matches the Tuesday A/B/C case, and a deactivated clinic with a matching window is still named. An empty date returns zeros, `currentAppointment: null`, and empty lists. The JSON has no `chiefComplaint`, `diagnosis`, `clinicalNotes`, or `vitals`. Seed the omitted-date case so each visit falls on its clinic's current local date
- [X] T009 [P] [US1] Write failing integration spec `test/integration/doctor-day-freshness.integration.spec.ts`. With Redis up, two reads of the same doctor and the same date inside 60 seconds, with no visit change, may share `generatedAt`. After `book`, `reschedule`, `cancel`, or `changeStatus` of that doctor's visit, the next read of each affected day matches the rows and carries a new `generatedAt`. A change to another doctor's visits leaves this doctor's summary unchanged. A rolled-back booking does not change `generatedAt`. Leave clinical-record creation for T021

### Implementation for User Story 1

- [X] T010 [P] [US1] Implement `assembleDoctorDay` in `src/modules/dashboards/dashboard-day.ts` until the User Story 1 cases in T006 pass. Pure function. No Nest or Prisma imports. Use `localCalendarDate` and `localWeekday` from `src/common/time/clinic-time.ts`. Counts are one set across every included visit, including when two clinics are on different local dates. A visit is in exactly one of `currentAppointment`, `additionalOpenAppointments`, `upcomingAppointments`, or counts only. Return `missingRecords: []`, `stillOpenRecords: []`, and `pastDeadlineCount: 0` until T018. `generatedAt` is the `now` the caller passed. The input shape is `DoctorDayInput` in [contracts/internal-services.md](./contracts/internal-services.md)
- [X] T011 [P] [US1] Implement `DoctorDayCache` in `src/modules/dashboards/doctor-day-cache.ts` until T007 passes. `read`, `write`, and `bump` match [contracts/internal-services.md](./contracts/internal-services.md). The generation key has no TTL. Parse cache JSON into the doctor-day view type at the cache boundary. Swallow only `CacheStoreUnavailableError`, log it, and do not scan keys
- [X] T012 [P] [US1] Create `src/modules/dashboards/dto/doctor-day.query-dto.ts` for the global `I18nValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`). Optional `date` must pass `isRealCalendarDate` from `src/modules/dashboards/dashboard-dates.ts`, with message `validation.dashboards.date`. Declare no other property, so `doctorId` and `forceRefresh` are rejected as unknown. No English or Arabic literal in the DTO
- [X] T013 [US1] Implement `DoctorDayService.getDay(doctorId, query, now)` in `src/modules/dashboards/doctor-day.service.ts`. On a cache hit, return the stored view. On a miss, load the doctor's working windows and their clinics, then appointments whose `startsAt` falls in a ±48 hour pad around `now` when `date` is omitted, or a ±14 hour pad around the chosen calendar date. Select `MedicalRecord.id` only and map it to `hasClinicalRecord`. Call `assembleDoctorDay`. If a patient profile required for a counted visit is missing, log the fault and fail the read rather than inventing a name. `cache.write` failure still returns the view. Do not load other-date charting gaps in this task. Do not write a `ClinicalAccessAudit` row
- [X] T014 [US1] Implement `GET /dashboards/doctor/daily` in `src/modules/dashboards/doctor-day.controller.ts` per [contracts/doctor-day-http-api.md](./contracts/doctor-day-http-api.md). `@Roles('DOCTOR')`. Pass `auth.userId` and `new Date()` into `getDay`. There is no `doctorId` route or query field. Do not add `@AuditsClinicalAccess` or `@Public()`
- [X] T015 [US1] Create `src/modules/dashboards/dashboards.module.ts` providing `DoctorDayService` and `DoctorDayCache`, exporting `DoctorDayCache`, and registering `DoctorDayController`. Import neither `AppointmentsModule` nor `MedicalRecordsModule`. Register `DashboardsModule` in `src/app.module.ts`. `PrismaModule` and `RedisModule` are already global
- [X] T016 [US1] After the transaction commits in `book`, `reschedule`, `cancel`, and `changeStatus` in `src/modules/appointments/appointments.service.ts`, call `DoctorDayCache.bump` with that appointment's `doctorId`. A rolled-back write must not bump. A cache failure must not fail the visit write. Do not bump from `list` or `getById`, and do not bump from `src/modules/scheduling/schedules.service.ts`. Import `DashboardsModule` in `src/modules/appointments/appointments.module.ts`

**Checkpoint**: A doctor can open their own day, another role cannot, and a visit change shows up on the next read. Missing-record lists stay empty. Independently demonstrable

---

## Phase 4: User Story 2 - Seeing visits that still need a clinical record (Priority: P1)

**Goal**: The same daily summary lists the selected day's in-progress and completed visits that have no clinical record, lists other-date visits still inside the recording deadline, and counts other-date visits already past that deadline. Creating the record removes the visit from those lists on the next read.

**Independent Test**: Mix visits that have a clinical record with visits that do not, on the selected date and on nearby dates, and confirm only the unfinished charting appears, with deadlines marked correctly.

### Tests for User Story 2 (write first, confirm they fail)

- [X] T017 [P] [US2] Extend `test/unit/dashboard-day.spec.ts` with failing cases for `assembleDoctorDay`. On the selected date, an in-progress visit and a completed visit with no clinical record both appear in `missingRecords`, earliest `startsAt` first, each with `pastDeadline` set from `endsAt` plus `deadlineHours`. A completed visit that already has a record does not appear. Scheduled, cancelled, and no-show visits do not appear. A completed visit on another date with no record whose deadline has not passed (`now <= deadline`) appears in `stillOpenRecords`, ordered by deadline then `startsAt`, and not in `missingRecords`. Other-date visits past the deadline increment `pastDeadlineCount` and are not listed. A selected-date visit past the deadline stays in `missingRecords` with `pastDeadline: true` and does not increment `pastDeadlineCount`. The caller passes `now` and `deadlineHours`. No Nest imports
- [X] T018 [US2] Extend `assembleDoctorDay` in `src/modules/dashboards/dashboard-day.ts` until T017 passes. Selected-day missing rows come from the included day set, including rows already past the deadline. `stillOpenRecords` and `pastDeadlineCount` come from the doctor's other dates. A selected-day visit is never also listed in `stillOpenRecords` or included in `pastDeadlineCount`. Each listed entry carries `appointmentId`, `patientId`, `patientName`, `clinicId`, `clinicName`, `startsAt`, `status`, `recordingDeadline`, and `pastDeadline`, and no clinical field
- [X] T019 [US2] Extend `DoctorDayService.getDay` in `src/modules/dashboards/doctor-day.service.ts` to load the doctor's other `IN_PROGRESS` and `COMPLETED` visits that have no `MedicalRecord` and whose deadline has not passed, plus a count of the rest, and pass both into `assembleDoctorDay`. Read `medicalRecordCreationDeadlineHours` from `ApplicationConfiguration` (env `MEDICAL_RECORD_CREATION_DEADLINE_HOURS`, default 72). Deadline instant is `Appointment.endsAt` plus that many hours. Select `MedicalRecord.id` only. Do not change the deadline setting, and do not create or amend a clinical record
- [X] T020 [P] [US2] Write failing integration spec `test/integration/doctor-day-pending.integration.spec.ts` covering the missing-records section of [quickstart.md](./quickstart.md) and FR-008 through FR-011. A listed entry shows the patient's name, the clinic, the start, the state, the appointment identifier, and the recording deadline, and the JSON has no `chiefComplaint`, `diagnosis`, `clinicalNotes`, `vitals`, or prescription field. Creating the clinical record and reading the day again removes that visit from `missingRecords` and `stillOpenRecords`
- [X] T021 [P] [US2] Extend `test/integration/doctor-day-freshness.integration.spec.ts` so `MedicalRecordsService.create` makes the next doctor-day read match the new row and carry a new `generatedAt`. `amend` and `appendAddendum` do not bump the generation
- [X] T022 [P] [US2] After the create transaction commits in `src/modules/medical-records/medical-records.service.ts`, call `DoctorDayCache.bump(appointment.doctorId)`. Do not call `bump` from `amend` or `appendAddendum`. A rolled-back create must not bump, and a cache failure must not fail the create. Import `DashboardsModule` in `src/modules/medical-records/medical-records.module.ts`

**Checkpoint**: Charting gaps are visible on the doctor's day, and saving the record clears them on the next read. Independently demonstrable against seeded visits and records

---

## Phase 5: User Story 3 - Reviewing clinic activity over a period (Priority: P2)

**Goal**: An administrator reads a date-bounded review of visit volume, cancellation rate, booking utilization, the busiest local start times, and the same totals clinic by clinic. A doctor, receptionist, or patient is refused. A repeat read may be up to 5 minutes old unless `forceRefresh=true`.

**Independent Test**: Load a known set of visits, working windows, and time off across two clinics and confirm every reported count, rate, utilization figure, and ranked start time. A doctor, receptionist, and patient are refused.

### Tests for User Story 3 (write first, confirm they fail)

- [X] T023 [P] [US3] Write failing unit spec `test/unit/dashboard-utilization.spec.ts` for `availableMinutes`, `roundPercent`, `rankStartTimes`, and `orderDoctors` in `src/modules/dashboards/dashboard-utilization.ts`. Pin the cases in [contracts/internal-services.md](./contracts/internal-services.md): window 09:00–12:00 with 30-minute slots and time off 09:00–10:00 yields `availableMinutes` 120, and `roundPercent(90, 120)` is 75; a 20-minute remainder after the last whole slot adds 0; time off that covers part of a slot removes that slot; time off outside a window removes nothing; elapsed slots on a past date still count; a local time that makes `localMinutesToInstant` throw contributes 0; the same time off is not subtracted a second time when two clinic totals are added; two clinics that each publish 180 minutes contribute 360 to the practice total; `roundPercent(2, 10)` is 20, `roundPercent(1, 3)` is 33.3, `roundPercent(2, 3)` is 66.7, `roundPercent(0, 0)` is `null`, and `roundPercent(110, 100)` is 110. `rankStartTimes` orders by count descending, then `HH:mm` ascending, returns at most 10, and does not add an eleventh row on a tie. `orderDoctors` orders numeric utilization descending, `null` after every number, then `doctorName` ascending, then `doctorId`. No Nest or Prisma imports
- [X] T024 [P] [US3] Write failing integration spec `test/integration/admin-analytics.integration.spec.ts` against real Postgres and Redis, following the admin section of [quickstart.md](./quickstart.md). `GET /api/v1/dashboards/admin/analytics` as an administrator pins: 2 cancelled of 10 → `cancellationRate` 20; zero visits → rate `null` and volume 0; 1 of 3 → 33.3; 2 of 3 → 66.7; the 09:00–12:00 window with time off 09:00–10:00 and three non-cancelled 30-minute visits → `availableMinutes` 120, `bookedMinutes` 90, `utilization` 75. A cancelled visit adds no booked minutes. A no-show, a scheduled visit, an in-progress visit, and a completed visit add their duration. A doctor with booked minutes and no published minutes has `utilization: null` and the booked minutes still present. Booked minutes above available minutes yield utilization above 100. Two active clinics, one with no visits, both appear, the quiet one zeroed, ordered by `clinicName`. A deactivated clinic with visits in the range is included. A deactivated clinic with none is omitted unless `clinicId` asks for it. Unknown `clinicId` is `404` and `dashboards.clinic_not_found`. End before start is `400` and `dashboards.range_inverted`. Inclusive length 367 is `400` and `dashboards.range_too_long`. `2026-02-31` is `400`. A doctor, receptionist, and patient receive `403`, and the stored admin copy is unchanged. Within 5 minutes, a second read without `forceRefresh=true` may keep the previous `generatedAt` after a new booking. `forceRefresh=true` returns figures that include that booking. The JSON has no `patientId`, `patientName`, or clinical field. Popular times include non-cancelled starts only, at most 10, busier first, earlier `HH:mm` first on a tie. Practice and per-clinic utilization use summed minutes, not the mean of the doctors' percentages. Doctors are ordered by utilization descending, `null` last, then name, then id. When Redis is unavailable the route still returns a calculated body

### Implementation for User Story 3

- [X] T025 [P] [US3] Implement `src/modules/dashboards/dashboard-utilization.ts` exporting `availableMinutes`, `roundPercent`, `rankStartTimes`, and `orderDoctors` until T023 passes. No Nest or Prisma imports. Emit consultations `[startMinute, startMinute + slotMinutes)` while `start + slotMinutes <= endMinute`. Drop a consultation whose half-open interval overlaps a time-off interval `[startsAt, endsAt)`. Convert each consultation with `localMinutesToInstant` from `src/common/time/clinic-time.ts`. Match weekday with `localWeekday`. Cross-clinic windows that cover the same clock time both count
- [X] T026 [P] [US3] Implement `loadVisitAggregates` and `loadPopularStartTimes` in `src/modules/dashboards/admin-analytics.query.ts` using parameterized `Prisma.sql` only. Bind caller values as parameters. The coarse bound is `startsAt >= earliest` and `startsAt < latest`, where those instants cover the calendar range in every clinic timezone in scope, expanded by 14 hours around the UTC date bounds. The precise predicate is `(a."startsAt" AT TIME ZONE c.timezone)::date` between the two calendar dates. Group by clinic, doctor, and status, and return the visit count plus booked minutes (`EXTRACT(EPOCH FROM (endsAt - startsAt)) / 60`) for every status except `CANCELLED`. Popular start times use `to_char` of the clinic-local start as `HH24:MI`, exclude `CANCELLED`, order by count descending then time ascending, and limit the SQL to 50 rows. The pure ranker still caps at 10. Parse each raw row into a named type at this boundary
- [X] T027 [P] [US3] Implement `AdminAnalyticsCache` in `src/modules/dashboards/admin-analytics-cache.ts` with `read`, `write`, and `invalidate` per [contracts/internal-services.md](./contracts/internal-services.md). Key `dash:admin:{startDate}:{endDate}:{clinicId|all}`, TTL 300 seconds. Miss or `CacheStoreUnavailableError` on read returns `null`. `write` and `invalidate` swallow that error. `invalidate` deletes only that key
- [X] T028 [P] [US3] Create `src/modules/dashboards/dto/admin-analytics.query-dto.ts`. `startDate` and `endDate` are required and must pass `isRealCalendarDate`, with messages `validation.dashboards.start_date` and `validation.dashboards.end_date`. Optional `clinicId` is a UUID with message `validation.dashboards.clinic_id`. Optional `forceRefresh` accepts only `true` or `false`, with message `validation.dashboards.force_refresh`, and omitted means false. Do not enforce range order or the 366-day cap in the DTO. No English or Arabic literal
- [X] T029 [US3] Implement `AdminAnalyticsService.getReview(query, now)` in `src/modules/dashboards/admin-analytics.service.ts` in the order in [contracts/internal-services.md](./contracts/internal-services.md). An unknown `clinicId` throws `ClinicNotFoundError` before any cache call. A deactivated clinic that exists is allowed. After both dates parse, `endDate` before `startDate` throws `RangeInvertedError`, and `inclusiveDayCount` above 366 throws `RangeTooLongError`, before any query. `forceRefresh` calls `invalidate` then calculates. Otherwise return a cache hit. Load aggregates, windows, and time off for doctors who have a window in scope or a visit in the aggregate. Available minutes come from `availableMinutes`. Rates come from `roundPercent` of summed booked and available minutes for that scope, not the mean of doctor rates. A practice-wide review includes every active clinic, including one with zero visits, plus any deactivated clinic that has a visit in the range. A `clinicId` request returns that clinic only. Omit a doctor with neither published minutes nor a visit in scope. Do not drop a suspended user who still has windows or visits. Order doctors with `orderDoctors` and start times with `rankStartTimes`. Clinic blocks are ordered by `clinicName`, then `clinicId`. A missing doctor profile is a logged fail-closed error. A cache write failure still returns the view. The body has no patient id, patient name, or clinical field, and this method writes no `ClinicalAccessAudit` row
- [X] T030 [US3] Implement `GET /dashboards/admin/analytics` in `src/modules/dashboards/admin-analytics.controller.ts` per [contracts/admin-analytics-http-api.md](./contracts/admin-analytics-http-api.md). `@Roles('ADMIN')`. Pass `new Date()` as `now`. Do not add `@AuditsClinicalAccess` or `@Public()`. Register `AdminAnalyticsController`, `AdminAnalyticsService`, and `AdminAnalyticsCache` on `src/modules/dashboards/dashboards.module.ts`, creating that module and its import in `src/app.module.ts` when User Story 1 has not registered them yet. Do not import `AppointmentsModule` or `MedicalRecordsModule`

**Checkpoint**: An administrator can review a period, force a fresh calculation, and be refused when the range or the clinic id is invalid. Another role cannot read or discard the cached review. Independently demonstrable

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Gates that apply once the stories above are in place

- [X] T031 [P] Run `npm test` and confirm `test/unit/i18n-parity.spec.ts` passes, then read the new Arabic strings in `src/i18n/ar/errors.json` and `src/i18n/ar/validation.json` for consistency with the existing catalogs
- [X] T032 [P] Confirm `src/modules/dashboards/dashboard-dates.ts`, `src/modules/dashboards/dashboard-day.ts`, and `src/modules/dashboards/dashboard-utilization.ts` import neither Nest nor Prisma, `src/modules/dashboards/admin-analytics.query.ts` binds parameters instead of concatenating caller input into SQL, neither controller in `src/modules/dashboards/` carries `@AuditsClinicalAccess`, `prisma/schema.prisma` has no new model or enum for this feature, and `package.json` has no new runtime dependency
- [X] T033 Add an integration assertion to `test/integration/doctor-day.integration.spec.ts` that a doctor's day with a full schedule returns in under 3 seconds (SC-001), and to `test/integration/admin-analytics.integration.spec.ts` that a year-long review including `forceRefresh=true` returns in under 3 seconds (SC-006)
- [X] T034 Run the gate from [quickstart.md](./quickstart.md): `npm run typecheck`, `npm run lint`, `npm test -- --testPathPattern=dashboard`, `npm run test:integration -- --testPathPattern=doctor-day|admin-analytics`, then the full `npm test` and `npm run test:integration`
- [X] T035 Walk the manual check in [quickstart.md](./quickstart.md) as a seeded doctor and as the seeded administrator, and confirm the paths, status codes, and body shapes in [contracts/doctor-day-http-api.md](./contracts/doctor-day-http-api.md) and [contracts/admin-analytics-http-api.md](./contracts/admin-analytics-http-api.md)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: No dependencies — start immediately
- **Foundational (Phase 2)**: Depends on Setup — **blocks all user stories**
- **User Stories (Phases 3–5)**: All depend on Foundational
- **Polish (Phase 6)**: Depends on the stories being delivered

### User story dependencies

- **US1 (P1)**: Depends only on Foundational. The route returns empty missing-record lists until US2. This is the MVP
- **US2 (P1)**: Depends on Foundational and on US1's `assembleDoctorDay`, `DoctorDayService`, `DoctorDayCache`, and `GET /dashboards/doctor/daily`. It does not depend on US3. T017 extends the spec T006 created. T021 extends the spec T009 created. T022 needs `DoctorDayCache` exported by T015
- **US3 (P2)**: Depends on Foundational (`dashboard-dates.ts`, `errors.ts`, and the i18n catalogs). It does not read the doctor-day cache and does not bump it. T030 edits `dashboards.module.ts` and `src/app.module.ts`, which T015 also edits, so land that wiring in one story at a time when US1 and US3 run together

### Within each story

- Tests are written first and must fail before implementation begins (Constitution IV)
- Pure modules before services, services before controllers, controllers before module registration
- A story's checkpoint is reachable without the later stories

### Sequencing constraints worth noting

- T003 depends on T002. T002, T004, and T005 touch different files and can run together
- T013 depends on T010, T011, and T012. T014 depends on T013. T015 depends on T014. T016 depends on T015
- T018 depends on T017. T019 depends on T018. T022 touches only medical-records files and can proceed once T015 has exported `DoctorDayCache` and T021 has been written
- T029 depends on T025, T026, T027, and T028. T030 depends on T029
- T005 is the only task that edits the four i18n catalogs, so later stories must not add keys there
- T016 edits `src/modules/appointments/appointments.service.ts` and `appointments.module.ts`. T022 edits `src/modules/medical-records/medical-records.service.ts` and `medical-records.module.ts`. Neither module is imported by `DashboardsModule`
- T033 extends integration specs created in T008 and T024, so it stays in Polish
- Window and time-off edits do not bump the doctor generation. Admin copies are not deleted by visit writes. Only `forceRefresh=true` on the admin route deletes an admin key, and a non-admin never reaches that code

---

## Parallel Execution Examples

**Foundational work that does not share a file** (after T001):

```bash
Task: "Write failing unit spec test/unit/dashboard-dates.spec.ts"
Task: "Create src/modules/dashboards/errors.ts"
Task: "Add dashboards keys to src/i18n/en and src/i18n/ar errors.json and validation.json"
```

**User Story 1 tests** (different files, write together, all should fail):

```bash
Task: "Write failing unit spec test/unit/dashboard-day.spec.ts"
Task: "Write failing unit spec test/unit/doctor-day-cache.spec.ts"
Task: "Write failing integration spec test/integration/doctor-day.integration.spec.ts"
Task: "Write failing integration spec test/integration/doctor-day-freshness.integration.spec.ts"
```

**User Story 1 pure modules and the query DTO** (after those tests fail):

```bash
Task: "Implement assembleDoctorDay in src/modules/dashboards/dashboard-day.ts"
Task: "Implement DoctorDayCache in src/modules/dashboards/doctor-day-cache.ts"
Task: "Create src/modules/dashboards/dto/doctor-day.query-dto.ts"
```

**User Story 2 tests** (after US1, different files):

```bash
Task: "Extend test/unit/dashboard-day.spec.ts with missing-record cases"
Task: "Write failing integration spec test/integration/doctor-day-pending.integration.spec.ts"
Task: "Extend test/integration/doctor-day-freshness.integration.spec.ts for clinical-record create"
```

**User Story 3, after Foundational, beside US1** (until the shared module file):

```bash
Task: "Write failing unit spec test/unit/dashboard-utilization.spec.ts"
Task: "Write failing integration spec test/integration/admin-analytics.integration.spec.ts"
Task: "Implement src/modules/dashboards/dashboard-utilization.ts"
Task: "Implement src/modules/dashboards/admin-analytics.query.ts"
Task: "Implement src/modules/dashboards/admin-analytics-cache.ts"
Task: "Create src/modules/dashboards/dto/admin-analytics.query-dto.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational (blocks every story)
3. Complete Phase 3: User Story 1
4. **STOP and VALIDATE**: Doctor-day counts, queue, clinic naming, role refusal, and visit-change freshness against real Postgres and Redis
5. Demo the doctor's day before charting gaps or the admin review exist

### Incremental Delivery

1. Setup + Foundational → date rules, errors, and both locales ready
2. US1 → a doctor can run the day's queue → **MVP**
3. US2 → the same screen shows charting gaps and clears them when the record is created → doctor day meets SC-005
4. US3 → an administrator can review a period, compare clinics, and force a fresh calculation
5. Polish → i18n parity, the 3-second checks, and the quickstart path

US1 is demonstrable on its own. The response already contains `missingRecords`, `stillOpenRecords`, and `pastDeadlineCount`, and those stay empty until US2.

### Parallel Team Strategy

After Foundational:

- Developer A: User Story 1, then User Story 2 (they share `dashboard-day.ts`, `doctor-day.service.ts`, and the doctor-day route)
- Developer B: User Story 3 as soon as Foundational finishes, joining `dashboards.module.ts` and `src/app.module.ts` only at T030

---

## Notes

- 35 tasks total: 1 setup, 4 foundational, 11 for US1, 6 for US2, 8 for US3, 5 polish
- 22 tasks are marked `[P]` as safely parallelizable
- Every task names an exact file path
- Verify each test fails before implementing against it — a test that passes immediately is testing nothing
- Commit after each task or logical group
- Do not add a Prisma migration, a dashboard table, a new npm dependency, a clinical-access audit write, or a patient field on the admin review
