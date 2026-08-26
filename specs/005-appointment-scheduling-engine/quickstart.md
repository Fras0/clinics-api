# Quickstart: Validating the Clinic Scheduling & Appointment Engine

**Feature**: `005-appointment-scheduling-engine` | **Date**: 2026-08-25

How to prove this feature works end to end. Scenarios map to the spec's success criteria; details of shapes and keys live in [contracts/](./contracts/) and [data-model.md](./data-model.md) rather than being repeated here.

## Prerequisites

- Node.js 24.x (`>=24.0.0 <25.0.0`) and a running Docker daemon (Testcontainers starts `postgres:16` and `redis:7` per integration suite)
- `npm ci`
- `luxon` and `@types/luxon` installed (new dependency, [research.md](./research.md) Decision 3)
- For manual exercise only: `docker compose up -d`, a `.env` derived from `.env.example`, `npm run db:migrate`, `npm run db:seed`

The seed already provisions `doctor@clinics.local`, `receptionist@clinics.local`, and `patient@clinics.local`, so manual walkthroughs need no extra account setup.

## Gates

```bash
npm run typecheck        # tsc --noEmit, zero errors (Constitution I)
npm run lint             # no new suppressions
npm test                 # unit project — pure logic, i18n parity
npm run test:integration  # Testcontainers PostgreSQL + Redis
npm run test:all         # everything, serialized
```

A change is mergeable only when all pass, plus the migration is reviewed for constraint and concurrency impact (Constitution, Development Workflow).

---

## Postman setup (manual scenarios)

Use these once before Scenario 1 (and whenever tokens expire). Base URL: `http://localhost:3000`.

Suggested Postman environment variables: `baseUrl`, `adminToken`, `doctorToken`, `receptionistToken`, `patientToken`, `patientBToken`, `adminId`, `doctorId`, `receptionistId`, `patientId`, `patientBId`, `clinicId`, `appointmentId`, `windowId`, `slotStartsAt`.

Passwords match `.env.example` / seed defaults (`SEED_ADMIN_*`, `SEED_TEST_ACCOUNTS_PASSWORD`). Adjust if your `.env` differs.

**1. Sign in as ADMIN** — save `tokens.accessToken` → `adminToken`, `user.id` → `adminId`

```http
POST {{baseUrl}}/api/v1/auth/login
Content-Type: application/json

{
  "email": "admin@clinics.local",
  "password": "ChangeMe_2026!"
}
```

**2. Sign in as DOCTOR** — save `doctorToken`, `doctorId`

```http
POST {{baseUrl}}/api/v1/auth/login
Content-Type: application/json

{
  "email": "doctor@clinics.local",
  "password": "SeedTest#2026!"
}
```

**3. Sign in as RECEPTIONIST** — save `receptionistToken`, `receptionistId`

```http
POST {{baseUrl}}/api/v1/auth/login
Content-Type: application/json

{
  "email": "receptionist@clinics.local",
  "password": "SeedTest#2026!"
}
```

**4. Sign in as PATIENT** — save `patientToken`, `patientId`

```http
POST {{baseUrl}}/api/v1/auth/login
Content-Type: application/json

{
  "email": "patient@clinics.local",
  "password": "SeedTest#2026!"
}
```

**5. (Optional) Register a second patient** for Scenario 4 / 6 — save `patientBToken`, `patientBId`

```http
POST {{baseUrl}}/api/v1/auth/register
Content-Type: application/json

{
  "email": "patient-b@clinics.local",
  "password": "SeedTest#2026!",
  "fullName": "Seed Patient B",
  "phone": "+10000000001"
}
```

Every protected request below needs:

```http
Authorization: Bearer {{…Token}}
Content-Type: application/json
```

Example Mondays inside the 90-day horizon (from ~2026-08-26): `2026-09-14`, `2026-09-21`, `2026-09-28`. In `Africa/Cairo`, local **09:00** is `…T06:00:00.000Z`, **09:30** is `…T06:30:00.000Z`, **10:00** is `…T07:00:00.000Z`. Prefer copying `startsAt` from `available-slots` rather than inventing times.

---

## Scenario 1 — Clinic and doctor availability (User Story 1)

Suite: `test/integration/clinics-schedules.integration.spec.ts`

1. As `ADMIN`, create a clinic with timezone `Africa/Cairo`; confirm it appears in the clinic list for a `PATIENT` caller.

```http
POST {{baseUrl}}/api/v1/clinics
Authorization: Bearer {{adminToken}}
Content-Type: application/json

{
  "name": "Maadi Physio Center",
  "addressLine": "12 Nile St, Maadi",
  "phone": "+201000000001",
  "timezone": "Africa/Cairo"
}
```

Expect `201`. Save `id` → `clinicId`.

```http
GET {{baseUrl}}/api/v1/clinics?page=1&pageSize=20
Authorization: Bearer {{patientToken}}
```

Expect `200` and the new clinic in `items`.

2. As `DOCTOR`, publish a Monday window `startMinute: 540, endMinute: 780, slotMinutes: 30`; expect `201` and a derived `slotCount` of 8.

```http
POST {{baseUrl}}/api/v1/doctors/me/schedule
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "clinicId": "{{clinicId}}",
  "weekday": "MONDAY",
  "startMinute": 540,
  "endMinute": 780,
  "slotMinutes": 30
}
```

Expect `201` with `slotCount: 8`. Save `id` → `windowId` if needed.

3. Post an overlapping Monday window (`720`–`900`); expect `409` / `scheduling.window_overlap` and confirm the original is untouched.

```http
POST {{baseUrl}}/api/v1/doctors/me/schedule
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "clinicId": "{{clinicId}}",
  "weekday": "MONDAY",
  "startMinute": 720,
  "endMinute": 900,
  "slotMinutes": 30
}
```

Expect `409` / `CONFLICT`. Then:

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/schedule
Authorization: Bearer {{doctorToken}}
```

Expect a single Monday window still `540`–`780` with `slotCount: 8`.

4. Declare time off over a clear period; expect `201`. Book an appointment inside a second period, then declare time off covering it; expect `409` / `scheduling.time_off_conflicts_appointments` with the blocking appointment enumerated in `details.blockingAppointments`, and confirm the appointment is still `SCHEDULED`.

Clear period (no bookings):

```http
POST {{baseUrl}}/api/v1/doctors/me/time-off
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "startsAt": "2026-09-01T00:00:00.000Z",
  "endsAt": "2026-09-08T00:00:00.000Z",
  "reason": "Conference"
}
```

Expect `201`. List a free Monday slot, then book it:

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/available-slots?date=2026-09-14&clinicId={{clinicId}}
Authorization: Bearer {{patientToken}}
```

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T06:00:00.000Z"
}
```

Expect `201` / `SCHEDULED`. Save `id` → `appointmentId`. Then cover that day with time off:

```http
POST {{baseUrl}}/api/v1/doctors/me/time-off
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "startsAt": "2026-09-14T00:00:00.000Z",
  "endsAt": "2026-09-16T00:00:00.000Z",
  "reason": "Blocked leave"
}
```

Expect `409` with `details.blockingAppointments` including `appointmentId`. Confirm status unchanged:

```http
GET {{baseUrl}}/api/v1/appointments/{{appointmentId}}
Authorization: Bearer {{patientToken}}
```

Expect `status: "SCHEDULED"`.

5. As `PATIENT`, attempt to create a clinic; expect `403` and no row written.

```http
POST {{baseUrl}}/api/v1/clinics
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "name": "Unauthorized Clinic",
  "addressLine": "Nowhere",
  "phone": "+201000000099",
  "timezone": "Africa/Cairo"
}
```

Expect `403` / `FORBIDDEN`. Re-list clinics as admin/patient — no new row for that name.

**Proves**: FR-001 – FR-006.

## Scenario 2 — Slot discovery (User Story 2)

Suite: `test/integration/available-slots.integration.spec.ts` and `test/unit/slot-generation.spec.ts`

1. Unit: a 09:00–12:00 window at 30 minutes with no bookings yields exactly six starts, 09:00 through 11:30.

*(No HTTP — run `npm test -- slot-generation`.)*

2. Unit: an existing 10:00 appointment removes only 10:00; a trailing remainder shorter than `slotMinutes` is never offered; with `now` inside the window, past starts are omitted.

*(No HTTP — same unit suite.)*

3. Integration: a day fully covered by time off returns `[]` with `200`, not an error.

Declare full-day time off for a Monday the doctor has a window on (use your `clinicId` / doctor from Scenario 1, or the seeded clinic), then:

```http
POST {{baseUrl}}/api/v1/doctors/me/time-off
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "startsAt": "2026-09-21T00:00:00.000Z",
  "endsAt": "2026-09-22T00:00:00.000Z",
  "reason": "Full day off"
}
```

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/available-slots?date=2026-09-21&clinicId={{clinicId}}
Authorization: Bearer {{patientToken}}
```

Expect `200` with `"slots": []`.

4. Integration: a doctor with windows at two clinics on the same day — query clinic A and confirm time committed at clinic B is excluded (this is the guarantee that a doctor is never offered in two places at once).

Create clinic B as admin, publish the same Monday window on clinic B, book a slot at clinic B, then query clinic A:

```http
POST {{baseUrl}}/api/v1/clinics
Authorization: Bearer {{adminToken}}
Content-Type: application/json

{
  "name": "Clinic B Dual Schedule",
  "addressLine": "2 Nile St",
  "phone": "+201000000002",
  "timezone": "Africa/Cairo"
}
```

Save as `clinicBId`.

```http
POST {{baseUrl}}/api/v1/doctors/me/schedule
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "clinicId": "{{clinicBId}}",
  "weekday": "MONDAY",
  "startMinute": 540,
  "endMinute": 780,
  "slotMinutes": 30
}
```

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicBId}}",
  "startsAt": "2026-09-28T06:00:00.000Z"
}
```

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/available-slots?date=2026-09-28&clinicId={{clinicId}}
Authorization: Bearer {{patientToken}}
```

Expect `200` — `slots` must **not** include `2026-09-28T06:00:00.000Z`.

5. Integration: request a past date and a date past the 90-day horizon; expect `400` with `validation.date.past` / `validation.date.beyond_horizon`.

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/available-slots?date=2026-08-03&clinicId={{clinicId}}
Authorization: Bearer {{patientToken}}
```

Expect `400` / `validation.date.past`.

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/available-slots?date=2027-01-01&clinicId={{clinicId}}
Authorization: Bearer {{patientToken}}
```

Expect `400` / `validation.date.beyond_horizon` (adjust the date if your clock / horizon differs).

**Proves**: FR-007 – FR-010, SC-002.

## Scenario 3 — Booking under concurrency (User Story 3)

Suite: `test/integration/appointment-concurrency.integration.spec.ts` — the suite that justifies the whole design.

1. Book a free slot as `PATIENT`; expect `201` in `SCHEDULED` and confirm the slot disappears from the availability list.

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/available-slots?date=2026-09-14&clinicId={{clinicId}}
Authorization: Bearer {{patientToken}}
```

Pick a free `startsAt` (e.g. `09:30` → `2026-09-14T06:30:00.000Z`) → `slotStartsAt`.

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "{{slotStartsAt}}"
}
```

Expect `201` / `SCHEDULED`. Re-run the available-slots GET — that `startsAt` must be gone.

2. Fire 10 simultaneous bookings at one slot with `Promise.all`. Assert exactly one `201`, nine `409` / `appointments.slot_already_booked`, and — by direct query — exactly one row for that doctor-instant. Repeat the trial loop to cover SC-001's 100 repetitions.

Postman: Collection Runner / parallel tabs with the **same** body (use a still-free `startsAt`, or register extra patients and use each token). Automated proof: `npm run test:integration -- appointment-concurrency`.

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "{{slotStartsAt}}"
}
```

Expect exactly one `201`; losers `409` / `appointments.slot_already_booked`.

3. Confirm no partial state: the losing requests created neither an appointment nor an `AppointmentEvent`.

For a losing request’s would-be id (or a random uuid):

```http
GET {{baseUrl}}/api/v1/appointments/<loser-or-random-uuid>
Authorization: Bearer {{adminToken}}
```

Expect `404`. Winner still has history:

```http
GET {{baseUrl}}/api/v1/appointments/{{appointmentId}}/history
Authorization: Bearer {{patientToken}}
```

Expect a single `BOOKED` event for the winner only.

4. Drop the slot lock's availability (pause the Redis container as `health.integration.spec.ts` already does) and attempt a booking; expect `503` / `appointments.booking_unavailable` and **no** appointment row — the fail-closed guarantee.

```bash
docker compose stop redis
# or: docker stop <redis-container-name>
```

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T07:00:00.000Z"
}
```

Expect `503` / `appointments.booking_unavailable`. Restore Redis before continuing (`docker compose start redis`).

5. Verify the database is the real arbiter: with locking bypassed, two direct concurrent inserts for the same doctor-instant still leave exactly one row, the second failing on `appointment_active_doctor_slot_key`.

*(No HTTP — proven by the concurrency integration suite / DB unique index; not a Postman step.)*

**Proves**: FR-012, FR-013, FR-032, SC-001.

## Scenario 4 — Booking rules (User Story 3, continued)

Suite: `test/integration/appointment-booking.integration.spec.ts`

Assign the receptionist to the clinic first (admin):

```http
PUT {{baseUrl}}/api/v1/receptionists/{{receptionistId}}/clinics
Authorization: Bearer {{adminToken}}
Content-Type: application/json

{
  "clinicIds": ["{{clinicId}}"]
}
```

1. As `RECEPTIONIST` assigned to the clinic, book for an identified patient; expect the appointment to belong to that patient.

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{receptionistToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T07:30:00.000Z",
  "patientId": "{{patientId}}"
}
```

Expect `201` with `patientId` equal to the seeded patient.

2. As `PATIENT`, book with another patient's `patientId`; expect `403`.

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T08:00:00.000Z",
  "patientId": "{{patientBId}}"
}
```

Expect `403`.

3. Book at an unaligned time, outside working hours, inside time off, and in the past; expect `400` / `appointments.slot_not_bookable` for each.

Unaligned (09:15 local):

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientBToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T06:15:00.000Z"
}
```

Outside hours (08:00 local):

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientBToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T05:00:00.000Z"
}
```

Inside time off (first create a short off covering 11:00–11:30 local if not already present):

```http
POST {{baseUrl}}/api/v1/doctors/me/time-off
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "startsAt": "2026-09-14T08:00:00.000Z",
  "endsAt": "2026-09-14T08:30:00.000Z",
  "reason": "Break"
}
```

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientBToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T08:00:00.000Z"
}
```

Past date:

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientBToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-08-03T06:00:00.000Z"
}
```

Each expects `400` / `appointments.slot_not_bookable`.

4. Book a second appointment overlapping one the patient already holds; expect `409` / `appointments.patient_overlap`.

Book once, then again at the same wall-clock (second doctor optional — same doctor/slot also conflicts via slot booking):

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientBToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "2026-09-14T07:00:00.000Z"
}
```

Expect `201`. Repeat the identical body (or another doctor at the same `startsAt`); expect `409` / `appointments.patient_overlap` or `appointments.slot_already_booked` accordingly.

**Proves**: FR-011, FR-014, FR-015.

## Scenario 5 — Lifecycle, history, and the cutoff (User Story 4)

Suite: `test/integration/appointment-lifecycle.integration.spec.ts` plus `test/unit/appointment-transitions.spec.ts` and `test/unit/appointment-policy.spec.ts`

1. Unit: assert all 25 ordered status pairs — exactly four succeed (`SCHEDULED → IN_PROGRESS | CANCELLED | NO_SHOW`, `IN_PROGRESS → COMPLETED`), the other 21 throw.

*(No HTTP — run `npm test -- appointment-transitions`.)*

2. Integration: reschedule to another open slot of the same doctor and clinic; confirm the old time is bookable again and the new time is race-protected. Then attempt a reschedule body carrying a different `doctorId`; expect `400` / `appointments.reschedule_immutable_fields`.

Book, then:

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/reschedule
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "startsAt": "2026-09-21T06:00:00.000Z"
}
```

Expect `200`. Re-list slots on the old date — old `startsAt` is free again. Illegal body:

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/reschedule
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "startsAt": "2026-09-21T06:30:00.000Z",
  "doctorId": "00000000-0000-4000-8000-000000000099"
}
```

Expect `400` / `appointments.reschedule_immutable_fields`.

3. Integration: cancel as the patient with a reason; confirm `CANCELLED`, the reason retained, and the time available again within a second.

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/cancel
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "reason": "Patient travelling"
}
```

Expect `200` / `CANCELLED` with `cancellationReason` set. Re-list available-slots — time is free again.

4. Integration: cancel as the **assigned doctor** inside the patient cutoff window; expect success. Repeat as the patient; expect `403` / `appointments.cutoff_passed`. Repeat as a receptionist assigned to the clinic; expect success.

Use an appointment starting within `APPOINTMENT_PATIENT_CANCEL_CUTOFF_MINUTES` (default **120**). Book a near-term slot (or use a future Monday and temporarily lower the cutoff in `.env` for the demo).

Doctor (succeeds inside cutoff):

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/cancel
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "reason": "Doctor emergency"
}
```

Patient (same situation on another near-term appointment):

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/cancel
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "reason": "Too late"
}
```

Expect `403` / `appointments.cutoff_passed`.

Receptionist (assigned clinic):

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/cancel
Authorization: Bearer {{receptionistToken}}
Content-Type: application/json

{
  "reason": "Clinic closed"
}
```

Expect `200`.

5. Integration: start then complete a consultation as the assigned doctor. Attempt to cancel it while `IN_PROGRESS`; expect `409` / `appointments.invalid_transition`.

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/status
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "status": "IN_PROGRESS"
}
```

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/cancel
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "reason": "Should fail"
}
```

Expect `409` / `appointments.invalid_transition`. Then complete:

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/status
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "status": "COMPLETED"
}
```

Expect `200`.

6. Integration: mark `NO_SHOW` before `endsAt` (expect `400` / `appointments.no_show_too_early`) and after (expect success).

Before `endsAt` (appointment still running / not ended):

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/status
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "status": "NO_SHOW"
}
```

Expect `400` / `appointments.no_show_too_early`. After `endsAt` has passed, repeat — expect `200` / `NO_SHOW`.

7. Integration: read `GET /appointments/:id/history` and confirm one event per change, in order, each naming the actor and role — and that no endpoint can modify or delete an event.

```http
GET {{baseUrl}}/api/v1/appointments/{{appointmentId}}/history
Authorization: Bearer {{patientToken}}
```

Expect ordered `events` with `actorId` / `actorRole` per change. There is no PATCH/DELETE for history events.

**Proves**: FR-016 – FR-023, FR-028, SC-004, SC-006, SC-007.

## Scenario 6 — Scope, non-disclosure, and paging

Suite: `test/integration/appointment-access.integration.spec.ts`

1. Patient B requests patient A's appointment by id; expect `404` / `appointments.not_found` — identical to a random uuid, so existence is never disclosed.

```http
GET {{baseUrl}}/api/v1/appointments/{{appointmentId}}
Authorization: Bearer {{patientBToken}}
```

```http
GET {{baseUrl}}/api/v1/appointments/00000000-0000-4000-8000-000000000099
Authorization: Bearer {{patientBToken}}
```

Both expect `404` / `appointments.not_found`.

2. An unassigned receptionist acts on an appointment at another clinic; expect `404`. Assign that clinic, retry, and expect success.

Clear assignments, then cancel (or GET) an appointment at `clinicId`:

```http
PUT {{baseUrl}}/api/v1/receptionists/{{receptionistId}}/clinics
Authorization: Bearer {{adminToken}}
Content-Type: application/json

{
  "clinicIds": []
}
```

```http
GET {{baseUrl}}/api/v1/appointments/{{appointmentId}}
Authorization: Bearer {{receptionistToken}}
```

Expect `404`. Re-assign and retry:

```http
PUT {{baseUrl}}/api/v1/receptionists/{{receptionistId}}/clinics
Authorization: Bearer {{adminToken}}
Content-Type: application/json

{
  "clinicIds": ["{{clinicId}}"]
}
```

```http
GET {{baseUrl}}/api/v1/appointments/{{appointmentId}}
Authorization: Bearer {{receptionistToken}}
```

Expect `200`.

3. A doctor who is not the assigned doctor attempts a status change; expect `403`.

Sign in / provision a second doctor (admin can create via your users flow, or use a second seeded doctor if present). Then:

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/status
Authorization: Bearer {{otherDoctorToken}}
Content-Type: application/json

{
  "status": "IN_PROGRESS"
}
```

Expect `403`.

4. List with `pageSize=250`; expect `400` / `validation.pagination.page_size_max` — rejected, not clamped. Then `pageSize=100` succeeds.

```http
GET {{baseUrl}}/api/v1/appointments?page=1&pageSize=250
Authorization: Bearer {{patientToken}}
```

Expect `400`.

```http
GET {{baseUrl}}/api/v1/appointments?page=1&pageSize=100
Authorization: Bearer {{patientToken}}
```

Expect `200`.

5. As `RECEPTIONIST` and `ADMIN`, list without `from`/`to`; expect `400` / `validation.appointment.date_range_required`. Patients and doctors listing their own may omit it.

```http
GET {{baseUrl}}/api/v1/appointments?page=1&pageSize=20
Authorization: Bearer {{receptionistToken}}
```

```http
GET {{baseUrl}}/api/v1/appointments?page=1&pageSize=20
Authorization: Bearer {{adminToken}}
```

Both expect `400`. With range:

```http
GET {{baseUrl}}/api/v1/appointments?page=1&pageSize=20&from=2026-09-01&to=2026-09-30
Authorization: Bearer {{adminToken}}
```

Expect `200`. Patient/doctor may omit `from`/`to`:

```http
GET {{baseUrl}}/api/v1/appointments?page=1&pageSize=20
Authorization: Bearer {{patientToken}}
```

6. Seed more than 20 appointments for one patient, page through with defaults, and confirm ordering by `startsAt`, a correct `total`, and no duplicates or gaps across pages.

Book 21+ distinct future Monday slots (or rely on the access integration suite). Then:

```http
GET {{baseUrl}}/api/v1/appointments?page=1&pageSize=20
Authorization: Bearer {{patientToken}}
```

```http
GET {{baseUrl}}/api/v1/appointments?page=2&pageSize=20
Authorization: Bearer {{patientToken}}
```

Expect `total` > 20, `items` ordered by `startsAt`, no id overlap across pages.

**Proves**: FR-024 – FR-027, FR-029, SC-005, SC-010.

## Scenario 7 — Localization and timezone correctness

Suites: `test/unit/i18n-parity.spec.ts`, `test/unit/clinic-time.spec.ts`, and `Accept-Language` assertions in the suites above

1. Parity spec confirms every new key exists in EN and AR.

*(No HTTP — `npm test -- i18n-parity`.)*

2. Re-run at least one failure per namespace with `Accept-Language: ar` and confirm the Arabic message is returned in the standard envelope.

```http
GET {{baseUrl}}/api/v1/clinics/00000000-0000-4000-8000-000000000099
Authorization: Bearer {{adminToken}}
Accept-Language: ar
```

Expect `404`, Arabic `message` (e.g. `العيادة غير موجودة.`).

```http
POST {{baseUrl}}/api/v1/doctors/me/schedule
Authorization: Bearer {{doctorToken}}
Accept-Language: ar
Content-Type: application/json

{
  "clinicId": "{{clinicId}}",
  "weekday": "MONDAY",
  "startMinute": 720,
  "endMinute": 900,
  "slotMinutes": 30
}
```

Expect `409`, Arabic overlap message.

3. Unit: a Monday 09:00 local window resolves to the correct instant on both sides of a DST transition for a zone that observes one, proving stored local minutes are not a fixed UTC offset.

*(No HTTP — `npm test -- clinic-time`.)*

**Proves**: FR-030, FR-031, SC-008.

## Manual smoke walkthrough

```bash
docker compose up -d && npm run db:migrate && npm run db:seed && npm run start:dev
```

Sign in as the seeded admin, create a clinic, sign in as the seeded doctor and publish a window, then as the seeded patient list `GET /api/v1/doctors/:doctorId/available-slots?date=...&clinicId=...` and book one of the returned `startsAt` values. Re-list slots to see it gone, cancel it, and re-list to see it return. Request the same failure twice with `Accept-Language: en` and `ar` to confirm localization end to end.

Copy-paste sequence (after Postman setup logins above):

```http
POST {{baseUrl}}/api/v1/clinics
Authorization: Bearer {{adminToken}}
Content-Type: application/json

{
  "name": "Smoke Test Clinic",
  "addressLine": "1 Test St",
  "phone": "+201000000010",
  "timezone": "Africa/Cairo"
}
```

Save `clinicId`.

```http
POST {{baseUrl}}/api/v1/doctors/me/schedule
Authorization: Bearer {{doctorToken}}
Content-Type: application/json

{
  "clinicId": "{{clinicId}}",
  "weekday": "MONDAY",
  "startMinute": 540,
  "endMinute": 780,
  "slotMinutes": 30
}
```

```http
GET {{baseUrl}}/api/v1/doctors/{{doctorId}}/available-slots?date=2026-09-14&clinicId={{clinicId}}
Authorization: Bearer {{patientToken}}
```

Copy a returned `startsAt` → `slotStartsAt`.

```http
POST {{baseUrl}}/api/v1/appointments
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "doctorId": "{{doctorId}}",
  "clinicId": "{{clinicId}}",
  "startsAt": "{{slotStartsAt}}"
}
```

Save `appointmentId`. Re-list slots — booked start missing. Cancel:

```http
PATCH {{baseUrl}}/api/v1/appointments/{{appointmentId}}/cancel
Authorization: Bearer {{patientToken}}
Content-Type: application/json

{
  "reason": "Smoke cancel"
}
```

Re-list slots — start returned. Localization check (same unknown clinic twice):

```http
GET {{baseUrl}}/api/v1/clinics/00000000-0000-4000-8000-000000000099
Authorization: Bearer {{adminToken}}
Accept-Language: en
```

```http
GET {{baseUrl}}/api/v1/clinics/00000000-0000-4000-8000-000000000099
Authorization: Bearer {{adminToken}}
Accept-Language: ar
```

Expect the same envelope shape; English then Arabic `message`.
