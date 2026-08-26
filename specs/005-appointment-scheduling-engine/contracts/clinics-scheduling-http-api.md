# Contract: Clinics & Scheduling HTTP API

**Feature**: `005-appointment-scheduling-engine` | All paths carry the existing `api/v1` global prefix.

Every route requires a valid access credential (the global `JwtAuthGuard` denies by default); none is `@Public()`. Role restrictions use the existing `@Roles()` decorator evaluated by `RolesGuard`. All errors use the established envelope from `HttpExceptionFilter`:

```json
{ "statusCode": 409, "message": "<localized>", "error": "CONFLICT", "timestamp": "2026-08-25T15:04:05.000Z", "path": "/api/v1/..." }
```

---

## Clinics

### `POST /api/v1/clinics` — `@Roles('ADMIN')` (FR-001)

Request:

```json
{ "name": "Maadi Physio Center", "addressLine": "12 Nile St, Maadi", "phone": "+201000000001", "timezone": "Africa/Cairo" }
```

`201` response:

```json
{ "id": "uuid", "name": "Maadi Physio Center", "addressLine": "12 Nile St, Maadi", "phone": "+201000000001", "timezone": "Africa/Cairo", "isActive": true }
```

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | field keys under `validation.clinic.*` (includes unknown IANA timezone) |
| 403 | `FORBIDDEN` | `auth.forbidden` |
| 409 | `CONFLICT` | `clinics.name_taken` |

### `GET /api/v1/clinics?page=1&pageSize=20&includeInactive=false` — any authenticated role

`200` returns a `Page<Clinic>`: `{ "items": [...], "page": 1, "pageSize": 20, "total": 3 }`.

### `GET /api/v1/clinics/:clinicId` — any authenticated role

`200` single clinic; `404 NOT_FOUND` / `clinics.not_found`.

### `PATCH /api/v1/clinics/:clinicId` — `@Roles('ADMIN')`

Partial body over `name`, `addressLine`, `phone`, `timezone`, `isActive`. Setting `isActive: false` stops new slot offers while leaving existing appointments intact and cancellable (spec edge case). `200` returns the updated clinic.

---

## Receptionist clinic assignments (FR-027)

### `PUT /api/v1/receptionists/:userId/clinics` — `@Roles('ADMIN')`

Replaces the full assignment set in one transaction (idempotent).

```json
{ "clinicIds": ["uuid-a", "uuid-b"] }
```

`200`: `{ "userId": "uuid", "clinicIds": ["uuid-a", "uuid-b"] }`. An empty array revokes everything, leaving the receptionist able to act on no appointments.

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `validation.clinicIds.invalid` |
| 404 | `NOT_FOUND` | `clinics.not_found`, `users.not_found` |
| 409 | `CONFLICT` | `clinics.user_not_receptionist` |

### `GET /api/v1/receptionists/:userId/clinics` — `@Roles('ADMIN')`, or the receptionist reading their own

`200`: `{ "userId": "uuid", "clinicIds": [...] }`.

---

## Doctor working windows (FR-002, FR-003, FR-006)

Two mount points share one service: `/doctors/me/...` for a doctor managing their own schedule, and `/doctors/:doctorId/...` restricted to `ADMIN`. `me` resolves from `@CurrentAuth()`, so a doctor can never address another doctor's schedule.

### `POST /api/v1/doctors/me/schedule` — `@Roles('DOCTOR')`

### `POST /api/v1/doctors/:doctorId/schedule` — `@Roles('ADMIN')`

```json
{ "clinicId": "uuid", "weekday": "MONDAY", "startMinute": 540, "endMinute": 780, "slotMinutes": 30 }
```

`540`/`780` are clinic-local minutes from midnight (09:00–13:00). `201` echoes the stored window with a derived `slotCount` (here `8`; any trailing remainder is not offered).

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `validation.schedule.start_before_end`, `validation.schedule.slot_minutes` |
| 403 | `FORBIDDEN` | `auth.forbidden` |
| 404 | `NOT_FOUND` | `clinics.not_found`, `scheduling.doctor_not_found` |
| 409 | `CONFLICT` | `scheduling.window_overlap` |

### `GET /api/v1/doctors/:doctorId/schedule` — any authenticated role

`200`: `{ "doctorId": "uuid", "windows": [...], "timeOff": [...] }`.

### `DELETE /api/v1/doctors/me/schedule/:windowId` — `@Roles('DOCTOR')` (admin variant available)

`204`. Existing appointments outside the remaining windows stay valid (spec edge case); only future slot offers change.

---

## Doctor time off (FR-004, FR-005)

### `POST /api/v1/doctors/me/time-off` — `@Roles('DOCTOR')` (admin variant available)

```json
{ "startsAt": "2026-09-01T00:00:00.000Z", "endsAt": "2026-09-08T00:00:00.000Z", "reason": "Conference" }
```

`201` echoes the stored period. When active appointments fall inside the period the request is rejected and the blockers are enumerated, so the caller can act on them:

```json
{
  "statusCode": 409,
  "message": "<localized>",
  "error": "CONFLICT",
  "details": {
    "blockingAppointments": [
      { "id": "uuid", "startsAt": "2026-09-02T07:00:00.000Z", "patientId": "uuid", "clinicId": "uuid" }
    ]
  },
  "timestamp": "...",
  "path": "/api/v1/doctors/me/time-off"
}
```

`details` is an additive optional field on the existing envelope, present only on this error.

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `validation.timeOff.start_before_end` |
| 409 | `CONFLICT` | `scheduling.time_off_conflicts_appointments` |

### `DELETE /api/v1/doctors/me/time-off/:timeOffId` — `@Roles('DOCTOR')` (admin variant available)

`204`.

---

## Available slots (FR-007 – FR-010)

### `GET /api/v1/doctors/:doctorId/available-slots?date=2026-09-14&clinicId=uuid` — any authenticated role

`200`:

```json
{
  "doctorId": "uuid",
  "clinicId": "uuid",
  "date": "2026-09-14",
  "timezone": "Africa/Cairo",
  "slotMinutes": 30,
  "slots": [
    { "startsAt": "2026-09-14T06:00:00.000Z", "endsAt": "2026-09-14T06:30:00.000Z", "localStart": "09:00" }
  ]
}
```

`slots` is `[]` — never an error — when the day has no window or is fully covered by time off (FR-009). Times committed at the doctor's *other* clinics are excluded (FR-008), and on today's date past start times are omitted (FR-007).

| Status | Category | Key |
|--------|----------|-----|
| 400 | `VALIDATION_ERROR` | `validation.date.past`, `validation.date.beyond_horizon`, `validation.date.format` |
| 404 | `NOT_FOUND` | `scheduling.doctor_not_found`, `clinics.not_found` |
