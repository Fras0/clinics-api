---

description: "Task list for feature implementation"
---

# Tasks: Clinic Scheduling & Appointment Engine

**Input**: Design documents from `/specs/005-appointment-scheduling-engine/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Test tasks are **mandatory**, not optional. Constitution IV (Test-First Development) is marked NON-NEGOTIABLE and requires failing tests before implementation, with infrastructure-dependent tests running against real Testcontainers PostgreSQL/Redis rather than mocks.

**Organization**: Grouped by the four user stories from spec.md so each is independently testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story the task serves (US1–US4)
- Exact file paths are given in every task

## Path Conventions

Single-project NestJS monolith at repository root: sources in `src/`, Prisma in `prisma/`, tests in `test/{unit,integration}/` (Jest projects `unit` and `integration` per `jest.config.ts`).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dependencies, configuration, and message catalogs that every later phase relies on

- [X] T001 Install `luxon` and `@types/luxon` via npm and confirm they appear in `package.json` (research.md Decision 3; the only permitted timezone library)
- [X] T002 [P] Add `APPOINTMENT_BOOKING_HORIZON_DAYS` (default 90), `APPOINTMENT_PATIENT_CANCEL_CUTOFF_MINUTES` (default 120), `APPOINTMENT_SLOT_LOCK_TTL_MS` (default 5000), and `APPOINTMENT_LIST_MAX_PAGE_SIZE` (default 100) to the Zod schema in `src/config/env.schema.ts`
- [X] T003 Map the four new variables into `ApplicationConfiguration` in `src/config/configuration.ts` and document them as commented optional entries in `.env.example` (depends on T002)
- [X] T004 [P] Add all `errors.clinics.*`, `errors.scheduling.*`, and `errors.appointments.*` keys to BOTH `src/i18n/en/errors.json` and `src/i18n/ar/errors.json` using the wording table in `contracts/i18n-keys.md`
- [X] T005 [P] Add all new `validation.*` field keys to BOTH `src/i18n/en/validation.json` and `src/i18n/ar/validation.json` per `contracts/i18n-keys.md`
- [X] T006 Run `npm test -- i18n-parity` to confirm the existing `test/unit/i18n-parity.spec.ts` passes with the new keys in both locales (depends on T004, T005)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, shared helpers, and error plumbing that ALL user stories need

**CRITICAL**: No user story work can begin until this phase is complete

### Tests first (red)

- [X] T007 [P] Write failing unit spec `test/unit/pagination.spec.ts` covering `toSkipTake`/`buildPage`, the default page size of 20, and page-size bounds (FR-025)
- [X] T008 [P] Write failing unit spec `test/unit/clinic-time.spec.ts` covering `localMinutesToInstant`, `instantToLocalHhMm`, `localCalendarDate`, and `isValidTimezone`, including both sides of a DST transition for a zone that observes one (FR-031)

### Implementation

- [X] T009 [P] Implement `src/common/pagination.ts` with `DEFAULT_PAGE_SIZE`, `Page<T>`, `toSkipTake`, and `buildPage` per `contracts/internal-services.md` (makes T007 green)
- [X] T010 [P] Implement `src/common/dto/pagination.query-dto.ts` with `page` (min 1, default 1) and `pageSize` (1..100, default 20) using `@Type`/`@Transform` coercion and `validation.pagination.*` message keys, so over-cap requests are rejected by the global pipe rather than clamped (FR-025)
- [X] T011 Implement `src/common/time/clinic-time.ts` as the sole `luxon` boundary per `contracts/internal-services.md` (makes T008 green; depends on T001)
- [X] T012 Add the `Weekday`, `AppointmentStatus`, and `AppointmentEventType` enums and the `Clinic`, `DoctorWorkingWindow`, `DoctorTimeOff`, `ReceptionistClinicAssignment`, `Appointment`, and `AppointmentEvent` models to `prisma/schema.prisma` exactly as specified in `data-model.md`, including every listed index and relation
- [X] T013 Generate the migration with `npm run db:migrate:dev -- --name init_scheduling_appointments`, then hand-edit `prisma/migrations/*_init_scheduling_appointments/migration.sql` to append the two partial unique indexes `appointment_active_doctor_slot_key` and `appointment_active_patient_slot_key` from `data-model.md` (depends on T012)
- [X] T014 Write failing integration spec `test/integration/scheduling-schema.integration.spec.ts` proving against real PostgreSQL that the migration applies cleanly, that two active appointments cannot share `(doctorId, startsAt)`, and that cancelling one frees the slot for a new insert (FR-012, FR-018) — reuse `startInfrastructure()` and `applyMigrations()` from `test/setup/`
- [X] T015 Add `SERVICE_UNAVAILABLE` to the `ErrorCategory` union and pass through an optional `details` field on the response envelope in `src/common/filters/http-exception.filter.ts` (FR-032; `details` is needed by the time-off conflict error)
- [X] T016 Create empty-but-wired `src/modules/clinics/clinics.module.ts`, `src/modules/scheduling/scheduling.module.ts`, and `src/modules/appointments/appointments.module.ts`, and register all three in `src/app.module.ts` after `AuthModule`

**Checkpoint**: Schema, helpers, and error plumbing ready — user story work can begin

---

## Phase 3: User Story 1 - Clinic locations and doctor availability (Priority: P1) — MVP

**Goal**: Administrators manage clinic locations and receptionist assignments; doctors publish weekly working windows and declare time off, with overlap and booking-conflict rules enforced.

**Independent Test**: Create clinics as an administrator, define a doctor's weekly hours and a time-off period as that doctor, read both back, and confirm an overlapping window is rejected — all without any booking capability existing.

### Tests for User Story 1 (red first)

- [X] T017 [P] [US1] Write failing integration spec `test/integration/clinics-schedules.integration.spec.ts` covering quickstart Scenario 1: clinic creation and listing, window publication with derived slot count, overlap rejection, time-off creation, time-off rejection with enumerated blocking appointments, and a patient's `403` on clinic creation

### Implementation for User Story 1

- [X] T018 [P] [US1] Implement domain errors `ClinicNotFoundError`, `ClinicNameTakenError`, and `UserNotReceptionistError` in `src/modules/clinics/errors.ts` following the `LocalizedDomainError` shape used by `src/modules/auth/errors.ts`
- [X] T019 [P] [US1] Implement domain errors `DoctorNotFoundError`, `WindowOverlapError`, and `TimeOffConflictsAppointmentsError` (carrying the blocking appointments) in `src/modules/scheduling/errors.ts`
- [X] T020 [P] [US1] Implement clinic DTOs in `src/modules/clinics/dto/` (`create-clinic.dto.ts`, `update-clinic.dto.ts`, `list-clinics.query-dto.ts`, `assign-clinics.dto.ts`), validating name/address/phone and rejecting unknown IANA timezones via `isValidTimezone`
- [X] T021 [P] [US1] Implement scheduling DTOs in `src/modules/scheduling/dto/` (`create-window.dto.ts` with `startMinute < endMinute` and `slotMinutes` bounds, `create-time-off.dto.ts` with `startsAt < endsAt`)
- [X] T022 [US1] Implement `ClinicsService` in `src/modules/clinics/clinics.service.ts` per `contracts/internal-services.md`, including `requireActive` for the later booking path (depends on T018, T020)
- [X] T023 [US1] Implement `ReceptionistAssignmentsService` in `src/modules/clinics/receptionist-assignments.service.ts`, replacing assignments delete-then-insert inside `PrismaService.runInTransaction` and verifying the target user's role is `RECEPTIONIST` (FR-027; depends on T018)
- [X] T024 [US1] Implement `ClinicsController` in `src/modules/clinics/clinics.controller.ts` for the clinic routes in `contracts/clinics-scheduling-http-api.md` with `@Roles('ADMIN')` on writes (depends on T022)
- [X] T025 [US1] Implement `ReceptionistAssignmentsController` in `src/modules/clinics/receptionist-assignments.controller.ts` for `PUT`/`GET /receptionists/:userId/clinics` (depends on T023)
- [X] T026 [US1] Implement `SchedulesService` in `src/modules/scheduling/schedules.service.ts` with the transactional window-overlap pre-check (FR-003) and the time-off conflict pre-check that enumerates blocking active appointments without cancelling any (FR-005; depends on T019, T021)
- [X] T027 [US1] Implement `SchedulesController` in `src/modules/scheduling/schedules.controller.ts` covering both the `/doctors/me/...` doctor mount and the `/doctors/:doctorId/...` admin mount for windows and time off, resolving `me` from `@CurrentAuth()` so a doctor can never address another doctor's schedule (FR-006; depends on T026)
- [X] T028 [US1] Wire providers, controllers, and exports in `src/modules/clinics/clinics.module.ts` and `src/modules/scheduling/scheduling.module.ts`, exporting `ReceptionistAssignmentsService` and `SchedulesService` for later phases (depends on T022–T027)
- [X] T029 [US1] Run `npm run test:integration -- clinics-schedules` and make T017 green

**Checkpoint**: Clinics, receptionist assignments, working windows, and time off fully functional and independently testable

---

## Phase 4: User Story 2 - Discovering bookable slots (Priority: P1)

**Goal**: Return concrete, ready-to-book start times for a doctor at a clinic on a date, excluding existing commitments, time off, and elapsed time.

**Independent Test**: Seed working hours, appointments, and time off, then request slots for several dates and confirm exactly the expected times come back.

**Dependency note**: Requires US1's clinics and working windows to exist. It does not require booking (US3).

### Tests for User Story 2 (red first)

- [X] T030 [P] [US2] Write failing unit spec `test/unit/slot-generation.spec.ts` covering quickstart Scenario 2 items 1–2: six 30-minute starts from a 09:00–12:00 window, removal of a booked slot, dropped trailing remainder, past-start exclusion with injected `now`, and empty results for no windows or a fully busy day (FR-007–FR-009)
- [X] T031 [P] [US2] Write failing integration spec `test/integration/available-slots.integration.spec.ts` covering multi-clinic exclusion, a day fully covered by time off returning `[]` with `200`, and `400` for past dates and dates beyond the 90-day horizon (FR-008, FR-009, FR-010)

### Implementation for User Story 2

- [X] T032 [US2] Implement the pure `generateSlots` function in `src/modules/scheduling/slot-generation.ts` exactly to the signature in `contracts/internal-services.md`, taking `now` as a parameter and never reading the clock (makes T030 green; depends on T011)
- [X] T033 [P] [US2] Implement `src/modules/scheduling/dto/available-slots.query-dto.ts` validating `date` format, rejecting past dates and dates beyond `APPOINTMENT_BOOKING_HORIZON_DAYS`, and requiring a `clinicId` uuid (FR-010; depends on T003)
- [X] T034 [US2] Implement `SlotsService` in `src/modules/scheduling/slots.service.ts`, loading the clinic-and-weekday windows, the doctor's time off, and the doctor's active appointments **across all clinics** before delegating to `generateSlots` (FR-008; depends on T032)
- [X] T035 [US2] Implement `SlotsController` in `src/modules/scheduling/slots.controller.ts` for `GET /doctors/:doctorId/available-slots` per `contracts/clinics-scheduling-http-api.md`, and register both in `scheduling.module.ts` (depends on T033, T034)
- [X] T036 [US2] Run `npm test -- slot-generation` and `npm run test:integration -- available-slots` and make T030 and T031 green

**Checkpoint**: Slot discovery works end to end; staff can answer "when can I see the doctor?"

---

## Phase 5: User Story 3 - Booking without double-booking (Priority: P1)

**Goal**: Book a slot for a patient — directly or via a receptionist — with exactly one booking ever holding a given doctor-and-time, and a fail-closed response when that cannot be guaranteed.

**Independent Test**: Book a free slot and watch it disappear from availability, then fire ten simultaneous requests at one slot and confirm exactly one confirmation and nine localized conflicts.

**Dependency note**: Requires US2's slot logic for server-side re-validation of the requested time.

### Tests for User Story 3 (red first)

- [X] T037 [P] [US3] Write failing unit spec `test/unit/appointment-access.spec.ts` covering every role/target combination of `canReadAppointment`, `canCancelAppointment`, and `canTransitionStatus`, including the unassigned-receptionist deny default (FR-024, FR-027)
- [X] T038 [P] [US3] Write failing integration spec `test/integration/appointment-booking.integration.spec.ts` covering quickstart Scenario 4: receptionist booking on behalf of a patient, a patient's `403` booking for someone else, `400` for unaligned/out-of-hours/in-time-off/past times, and `409` patient overlap (FR-011, FR-014, FR-015)
- [X] T039 [P] [US3] Write failing integration spec `test/integration/appointment-concurrency.integration.spec.ts` covering quickstart Scenario 3: 10 concurrent bookings yielding exactly one `201` and nine `409` across repeated trials, no partial state for losers, `503` with no row written when the lock store is paused, and exactly one surviving row when two direct concurrent inserts race the partial unique index (FR-012, FR-013, FR-032, SC-001)

### Implementation for User Story 3

- [X] T040 [P] [US3] Implement all appointment domain errors listed in `contracts/internal-services.md` in `src/modules/appointments/errors.ts`, including `BookingUnavailableError` mapping to `503 SERVICE_UNAVAILABLE` (depends on T015)
- [X] T041 [P] [US3] Implement the pure transition table `ALLOWED_TRANSITIONS`, `ACTIVE_STATUSES`, `canTransition`, and `assertTransition` in `src/modules/appointments/appointment-transitions.ts` (FR-017; the enforcement spec lands in US4, but `ACTIVE_STATUSES` is needed now and must match the partial index predicate)
- [X] T042 [P] [US3] Implement the pure scope predicates in `src/modules/appointments/appointment-access.ts` per `contracts/internal-services.md` (makes T037 green)
- [X] T043 [P] [US3] Implement `src/modules/appointments/dto/book-appointment.dto.ts` and `src/modules/appointments/dto/list-appointments.query-dto.ts`, the latter extending the shared pagination DTO and requiring `from`/`to` for multi-patient listings (FR-025, FR-026; depends on T010)
- [X] T044 [US3] Implement `BookingLockService` in `src/modules/appointments/booking-lock.service.ts` wrapping the existing `DistributedLockService`: key `appointment:doctor:{id}:slot:{iso}`, TTL from config, `SlotAlreadyBookedError` when not acquired, `BookingUnavailableError` when the store is unreachable, and release in `finally` (FR-012, FR-032; depends on T040)
- [X] T045 [US3] Implement `AppointmentHistoryService` in `src/modules/appointments/appointment-history.service.ts` whose `record` **requires** a `Prisma.TransactionClient`, making one-event-per-change structurally true, with no update or delete path (FR-028)
- [X] T046 [US3] Implement `AppointmentsService.book` in `src/modules/appointments/appointments.service.ts`: resolve scope, re-validate the requested time against generated slots, take the slot lock, then inside `runInTransaction` re-check availability, insert the appointment, and record the `BOOKED` event — translating Prisma `P2002` on each partial index to `SlotAlreadyBookedError` or `PatientOverlapError` (depends on T041–T045)
- [X] T047 [US3] Implement `AppointmentsService.list` and `getById` with server-side scope narrowing that query parameters cannot widen, ordered by `startsAt` (FR-024–FR-026; depends on T042, T043)
- [X] T048 [US3] Implement `AppointmentsController` in `src/modules/appointments/appointments.controller.ts` for `POST /appointments`, `GET /appointments`, and `GET /appointments/:id` per `contracts/appointments-http-api.md`, and wire providers in `appointments.module.ts` (depends on T046, T047)
- [X] T049 [US3] Run `npm test -- appointment-access`, then `npm run test:integration -- appointment-booking` and `npm run test:integration -- appointment-concurrency`, making T037–T039 green

**Checkpoint**: Booking is safe under concurrency — the core promise of this phase is demonstrable

---

## Phase 6: User Story 4 - Rescheduling, cancelling, and progressing (Priority: P2)

**Goal**: Move, cancel, and advance appointments through their lifecycle with legal transitions, role rules, the patient cutoff, and readable history.

**Independent Test**: Against pre-existing appointments, attempt every transition from every state and confirm allowed ones succeed and forbidden ones are rejected, with availability updating accordingly.

### Tests for User Story 4 (red first)

- [X] T050 [P] [US4] Write failing unit spec `test/unit/appointment-transitions.spec.ts` asserting all 25 ordered status pairs mechanically — exactly four succeed, the other 21 throw (FR-017, SC-004)
- [X] T051 [P] [US4] Write failing unit spec `test/unit/appointment-policy.spec.ts` covering `isPatientCutoffPassed`, `canMarkNoShow`, and `isWithinBookingHorizon` with injected `now` (FR-021, FR-023)
- [X] T052 [P] [US4] Write failing integration spec `test/integration/appointment-lifecycle.integration.spec.ts` covering quickstart Scenario 5: reschedule with old time freed and immutable-field rejection, cancel with reason, doctor cancelling inside the cutoff while the patient is refused, `IN_PROGRESS` cancel rejection, no-show before and after `endsAt`, and one ordered history event per change
- [X] T053 [P] [US4] Write failing integration spec `test/integration/appointment-access.integration.spec.ts` covering quickstart Scenario 6: `404` non-disclosure for another patient's appointment and for an unassigned receptionist, `403` for a non-assigned doctor's status change, `pageSize=250` rejected rather than clamped, missing date range rejected for staff listings, and correct ordering/total across pages

### Implementation for User Story 4

- [X] T054 [P] [US4] Implement the pure `isPatientCutoffPassed`, `canMarkNoShow`, and `isWithinBookingHorizon` functions in `src/modules/appointments/appointment-policy.ts` (makes T051 green)
- [X] T055 [P] [US4] Implement `src/modules/appointments/dto/reschedule-appointment.dto.ts` (accepting only `startsAt`), `cancel-appointment.dto.ts` (requiring a 1..500 character reason), and `change-status.dto.ts` (restricted to `IN_PROGRESS`, `COMPLETED`, `NO_SHOW`)
- [X] T056 [US4] Implement `AppointmentsService.reschedule`: reject bodies carrying a different doctor or clinic with `RescheduleImmutableFieldsError`, apply the patient cutoff, then reuse the lock plus transaction path to move the time, release the old slot, and record a `RESCHEDULED` event (FR-018, FR-019, FR-021; depends on T046, T054)
- [X] T057 [US4] Implement `AppointmentsService.cancel` permitting the patient (subject to cutoff), the assigned doctor (exempt), an assigned receptionist, or an administrator, capturing the reason and recording a `CANCELLED` event (FR-020, FR-021; depends on T054)
- [X] T058 [US4] Implement `AppointmentsService.changeStatus` gated by `assertTransition`, restricted to the assigned doctor or an administrator, and refusing `NO_SHOW` before `endsAt`, recording a `STATUS_CHANGED` event (FR-017, FR-022, FR-023; depends on T041, T054)
- [X] T059 [US4] Implement `AppointmentHistoryService.list` and the `GET /appointments/:id/history` endpoint, reusing the appointment read predicate so out-of-scope callers get `404` (FR-029; depends on T045, T047)
- [X] T060 [US4] Add the `PATCH .../reschedule`, `PATCH .../cancel`, and `PATCH .../status` routes to `src/modules/appointments/appointments.controller.ts` per `contracts/appointments-http-api.md` (depends on T056–T058)
- [X] T061 [US4] Run `npm test -- appointment-transitions appointment-policy` and `npm run test:integration -- appointment-lifecycle appointment-access`, making T050–T053 green

**Checkpoint**: All four user stories independently functional

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T062 [P] Add `Accept-Language: ar` assertions for at least one error per new namespace (`clinics`, `scheduling`, `appointments`) to the existing integration suites, mirroring `test/integration/errors.contract.integration.spec.ts` (FR-030, SC-008)
- [X] T063 [P] Verify the SC-009/SC-010 performance targets: seed a doctor with a full 8-hour day plus a year of history and a patient with 5 years of visits, then assert slot listing and every appointment page stay within the 3-second budget in `test/integration/available-slots.integration.spec.ts` and `test/integration/appointment-access.integration.spec.ts`
- [X] T064 Extend `prisma/seed.ts` with a non-production sample clinic and a working window for the seeded doctor so the quickstart manual walkthrough runs without hand-crafted setup
- [X] T065 Update `README.md` with the new endpoint groups, the four new environment variables, and a note that single occupancy is enforced by the partial unique index (not application code)
- [X] T066 Run the full gate: `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm run test:all` — all must pass with zero new lint suppressions (Constitution, Development Workflow & Quality Gates)
- [X] T067 Walk through `quickstart.md` Scenarios 1–7 manually against `docker compose up -d` and confirm each stated outcome

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies — start immediately
- **Foundational (Phase 2)**: depends on Setup; **blocks all user stories**
- **US1 (Phase 3)**: depends on Foundational only
- **US2 (Phase 4)**: depends on Foundational + US1 (needs clinics and working windows to compute against)
- **US3 (Phase 5)**: depends on Foundational + US2 (re-validates requested times through slot generation)
- **US4 (Phase 6)**: depends on Foundational + US3 (transitions operate on booked appointments)
- **Polish (Phase 7)**: depends on all stories

### Honest note on story independence

The template's ideal is fully parallel stories. That is not true here, and pretending otherwise would mislead: availability must exist before slots can be computed, slots before a booking can be validated, and a booking before it can be rescheduled. The stories remain independently *testable* and independently *demoable* — each phase's checkpoint delivers standalone value — but they must be built in order US1 → US2 → US3 → US4.

### Within Each User Story

- Tests are written FIRST and must fail before implementation (Constitution IV)
- Pure logic modules before services; services before controllers; controllers before module wiring
- Prisma models and the migration precede any service that queries them

### Parallel Opportunities

- T002, T004, T005 in Setup
- T007 and T008 (both red specs) in Foundational, then T009 and T010 together
- All `[P]` red specs at the start of each story phase
- Within US1: T018–T021 (errors and DTOs across four separate files)
- Within US3: T037–T039 (specs), then T040–T043 (errors, pure modules, DTOs)
- Within US4: T050–T053 (specs), then T054 and T055
- T062, T063 in Polish

---

## Parallel Example: User Story 3

```bash
# Write all three failing specs together:
Task: "Unit spec test/unit/appointment-access.spec.ts"
Task: "Integration spec test/integration/appointment-booking.integration.spec.ts"
Task: "Integration spec test/integration/appointment-concurrency.integration.spec.ts"

# Then the independent implementation files together:
Task: "Domain errors src/modules/appointments/errors.ts"
Task: "Transition table src/modules/appointments/appointment-transitions.ts"
Task: "Scope predicates src/modules/appointments/appointment-access.ts"
Task: "Booking and listing DTOs src/modules/appointments/dto/"
```

---

## Implementation Strategy

### MVP scope

Phases 1–3 (Setup + Foundational + US1) form the smallest shippable increment: administrators can register clinics and assign receptionists, and doctors can publish availability and declare time off. It delivers real value — a queryable operating map of the practice — with no booking surface at all.

### Recommended increments

1. Phases 1–2 → foundation ready (schema, helpers, error plumbing)
2. Phase 3 → **MVP**: clinics, assignments, schedules, time off — stop and validate
3. Phase 4 → slot discovery: staff can answer availability questions
4. Phase 5 → booking with the concurrency guarantee proven under load — the phase's core promise
5. Phase 6 → full lifecycle and history
6. Phase 7 → localization sweep, performance verification, gates

### Parallel team strategy

Because the stories are sequential, split within phases rather than across them: one developer on the red specs while another implements the previous task's green path, and use the `[P]` groupings above for genuinely independent files. The natural two-person seam is US1's clinics module versus its scheduling module (T022–T025 against T026–T027).

---

## Notes

- `[P]` means different files with no dependency on incomplete work
- Verify every test fails before implementing against it — a test that passes on first write is not testing what you think
- The partial unique index, not application logic, is the authority on single occupancy; never "fix" a concurrency test by adding an application-level check
- `ACTIVE_STATUSES` in `appointment-transitions.ts` and the `WHERE status IN (...)` predicate in the migration must stay in lockstep
- Commit after each task or logical group; stop at any checkpoint to validate a story independently
