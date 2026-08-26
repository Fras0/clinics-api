# Contract: Appointments HTTP API

**Feature**: `005-appointment-scheduling-engine` | All paths carry the existing `api/v1` global prefix.

Every route requires a valid access credential. Scope rule (FR-024, [research.md](../research.md) Decision 6): when the caller's **role** is wrong for the capability the answer is `403 FORBIDDEN`; when the role is right but the **record** is outside their scope the answer is `404 NOT_FOUND` with `appointments.not_found`, so existence is never disclosed.

Appointment representation used throughout:

```json
{
  "id": "uuid",
  "patientId": "uuid",
  "doctorId": "uuid",
  "clinicId": "uuid",
  "startsAt": "2026-09-14T06:00:00.000Z",
  "endsAt": "2026-09-14T06:30:00.000Z",
  "status": "SCHEDULED",
  "cancellationReason": null,
  "timezone": "Africa/Cairo",
  "localStart": "2026-09-14 09:00"
}
```

---

## `POST /api/v1/appointments` — `@Roles('PATIENT', 'RECEPTIONIST')` (FR-011 – FR-015)

```json
{ "doctorId": "uuid", "clinicId": "uuid", "startsAt": "2026-09-14T06:00:00.000Z", "patientId": "uuid" }
```

`patientId` is **omitted or must equal the caller** for a `PATIENT`, and **required** for a `RECEPTIONIST`. A patient supplying someone else's id gets `403`.

`201` returns the appointment in `SCHEDULED`.

| Status | Category | Key | Cause |
|--------|----------|-----|-------|
| 400 | `VALIDATION_ERROR` | `validation.appointment.starts_at`, `appointments.slot_not_bookable` | Unaligned start, outside working hours, inside time off, in the past (FR-014) |
| 403 | `FORBIDDEN` | `auth.forbidden` | Patient booking for another patient; receptionist booking at an unassigned clinic |
| 404 | `NOT_FOUND` | `scheduling.doctor_not_found`, `clinics.not_found` | |
| 409 | `CONFLICT` | `appointments.slot_already_booked` | Lost the race or the partial unique index rejected the insert (FR-012, FR-013) |
| 409 | `CONFLICT` | `appointments.patient_overlap` | Caller already holds an active overlapping appointment (FR-015) |
| 503 | `SERVICE_UNAVAILABLE` | `appointments.booking_unavailable` | Single-occupancy guarantee unenforceable — fails closed (FR-032) |

**Concurrency contract (SC-001)**: for N simultaneous requests on one slot, exactly one returns `201` and the rest return `409` with `appointments.slot_already_booked`. No partial state is ever written — losers create neither an appointment nor a history entry (FR-013).

---

## `GET /api/v1/appointments` (FR-024 – FR-026)

Query parameters:

| Param | Rules |
|-------|-------|
| `page` | ≥ 1, default 1 |
| `pageSize` | 1..100, default 20; **over-cap is rejected, not clamped** (FR-025) |
| `from`, `to` | ISO dates; **required** for `RECEPTIONIST` and `ADMIN` callers (FR-026), optional for `PATIENT` and `DOCTOR` |
| `status` | optional `AppointmentStatus` filter |
| `clinicId`, `doctorId`, `patientId` | optional filters, always intersected with the caller's own scope |

Scope is applied server-side from `@CurrentAuth()` and can never be widened by a query parameter: a patient sees only their own, a doctor only their assignments, a receptionist only their assigned clinics, an administrator everything.

`200` returns `Page<Appointment>` ordered by `startsAt` ascending:

```json
{ "items": [ /* Appointment */ ], "page": 1, "pageSize": 20, "total": 137 }
```

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `validation.pagination.page_size_max`, `validation.appointment.date_range_required` |

## `GET /api/v1/appointments/:appointmentId`

`200` single appointment, or `404` / `appointments.not_found` when missing **or** out of scope.

---

## `PATCH /api/v1/appointments/:appointmentId/reschedule` — `@Roles('PATIENT', 'RECEPTIONIST', 'ADMIN')` (FR-018, FR-019, FR-021)

```json
{ "startsAt": "2026-09-15T07:00:00.000Z" }
```

`startsAt` is the **only** accepted field; `whitelist: true` on the global pipe strips unknown properties, and a body carrying `doctorId` or `clinicId` is rejected with `appointments.reschedule_immutable_fields` so the caller is told to cancel and rebook rather than silently ignored.

`200` returns the moved appointment. The old time becomes available within 1 s (SC-006) and the new time is protected by the same lock plus partial unique index as an original booking.

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `appointments.reschedule_immutable_fields`, `appointments.slot_not_bookable` |
| 403 | `FORBIDDEN` | `auth.forbidden`, `appointments.cutoff_passed` (patient inside the cutoff, FR-021) |
| 404 | `NOT_FOUND` | `appointments.not_found` |
| 409 | `CONFLICT` | `appointments.slot_already_booked`, `appointments.invalid_transition` (not `SCHEDULED`) |
| 503 | `SERVICE_UNAVAILABLE` | `appointments.booking_unavailable` |

## `PATCH /api/v1/appointments/:appointmentId/cancel` — `@Roles('PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN')` (FR-020, FR-021)

```json
{ "reason": "Patient travelling" }
```

`reason` is required (1..500 chars) and retained on the appointment. Permitted callers: the appointment's patient (subject to the cutoff), its **assigned doctor** (exempt from the cutoff, FR-020), a receptionist assigned to its clinic, or an administrator.

`200` returns the appointment in `CANCELLED`; the time returns to availability.

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `validation.appointment.reason_required` |
| 403 | `FORBIDDEN` | `appointments.cutoff_passed` (patient only), `auth.forbidden` |
| 404 | `NOT_FOUND` | `appointments.not_found` |
| 409 | `CONFLICT` | `appointments.invalid_transition` (already terminal, or `IN_PROGRESS` — FR-017) |

## `PATCH /api/v1/appointments/:appointmentId/status` — `@Roles('DOCTOR', 'ADMIN')` (FR-017, FR-022, FR-023)

```json
{ "status": "IN_PROGRESS" }
```

Accepts `IN_PROGRESS`, `COMPLETED`, `NO_SHOW`. `DOCTOR` callers must be the **assigned** doctor; any other doctor gets `403`. Legal edges only: `SCHEDULED → IN_PROGRESS | NO_SHOW`, `IN_PROGRESS → COMPLETED`.

`200` returns the updated appointment.

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `appointments.no_show_too_early` (before `endsAt`, FR-023) |
| 403 | `FORBIDDEN` | `auth.forbidden` (not the assigned doctor) |
| 404 | `NOT_FOUND` | `appointments.not_found` |
| 409 | `CONFLICT` | `appointments.invalid_transition` |

---

## `GET /api/v1/appointments/:appointmentId/history` (FR-028, FR-029)

Readable by exactly the parties who may read the appointment itself; out-of-scope callers get `404`.

`200`:

```json
{
  "appointmentId": "uuid",
  "events": [
    { "id": "uuid", "type": "BOOKED", "actorId": "uuid", "actorRole": "PATIENT", "fromStatus": null, "toStatus": "SCHEDULED", "fromStartsAt": null, "toStartsAt": null, "reason": null, "occurredAt": "2026-09-01T10:00:00.000Z" },
    { "id": "uuid", "type": "RESCHEDULED", "actorId": "uuid", "actorRole": "RECEPTIONIST", "fromStatus": "SCHEDULED", "toStatus": "SCHEDULED", "fromStartsAt": "2026-09-14T06:00:00.000Z", "toStartsAt": "2026-09-15T07:00:00.000Z", "reason": null, "occurredAt": "2026-09-02T08:30:00.000Z" },
    { "id": "uuid", "type": "CANCELLED", "actorId": "uuid", "actorRole": "DOCTOR", "fromStatus": "SCHEDULED", "toStatus": "CANCELLED", "fromStartsAt": null, "toStartsAt": null, "reason": "Doctor emergency", "occurredAt": "2026-09-03T09:00:00.000Z" }
  ]
}
```

Ordered by `occurredAt` ascending. There is no write, update, or delete endpoint for events — they are produced only as a side effect of an appointment change, inside the same transaction (SC-007).
