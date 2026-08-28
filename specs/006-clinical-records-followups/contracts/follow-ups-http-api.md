# Contract: Follow-ups HTTP API

**Feature**: `006-clinical-records-followups` | Base prefix: `/api/v1`

All routes require a Bearer access token.

---

## `POST /medical-records/:recordId/follow-up`

Flag that the patient should be seen again (FR-022, FR-023, FR-024).

**Roles**: `DOCTOR` — the recommending doctor must be the record's author.

**Request**

```json
{
  "timeframeDays": 14,
  "reason": "Review response to antibiotics and repeat chest examination."
}
```

`timeframeDays` must be a positive integer no greater than the configured booking horizon (`APPOINTMENT_BOOKING_HORIZON_DAYS`, default 90). The recommended date is derived by the server as the visit date plus that many days (FR-022) — clients never supply it.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `201` | Created `PENDING`; a `CREATED` notification is written in the same transaction | — |
| `400` | `timeframeDays` ≤ 0, non-integer, or beyond the horizon; blank reason | `validation.followUps.*` |
| `403` | Caller is a doctor but not the record's author | `auth.forbidden` |
| `409` | This visit already has an open follow-up | `followUps.already_open` |
| `404` | Record not visible | `followUps.record_not_found` |

The `409` is backed by a partial unique index on `(recordId) WHERE status = 'PENDING'`, so it holds under concurrent requests rather than depending on a check-then-insert.

**Response body** (`FollowUpView`)

```json
{
  "id": "uuid",
  "recordId": "uuid",
  "patient": { "id": "uuid", "fullName": "…" },
  "recommendingDoctor": { "id": "uuid", "fullName": "…" },
  "clinicId": "uuid",
  "timeframeDays": 14,
  "recommendedDate": "2026-09-10",
  "reason": "…",
  "status": "PENDING",
  "overdue": false,
  "linkedAppointmentId": null,
  "createdAt": "2026-08-27T10:20:00.000Z"
}
```

---

## `GET /follow-ups/pending`

The queue of recommendations awaiting a booking (FR-026, FR-027).

**Roles**: `RECEPTIONIST`, `ADMIN`, `DOCTOR` — each sees a different slice.

**Query**: extends `PaginationQueryDto`; optional `clinicId` filter for administrators.

**Scoped results**

| Requester | Sees |
|---|---|
| Receptionist | Only follow-ups at clinics they are assigned to |
| Administrator | All follow-ups practice-wide |
| Doctor | Only follow-ups arising from their own visits |
| Patient | `403` — the pending queue is a staff work list |

Ordered by `recommendedDate` ascending, soonest first. Entries whose recommended date has passed carry `"overdue": true` and are **still listed** — never hidden or auto-cancelled (FR-027). Backed by the `(clinicId, status, recommendedDate)` index as a single scan.

---

## `POST /follow-ups/:followUpId/link`

Attach a booked appointment, satisfying the recommendation (FR-028, FR-028a, FR-028b).

**Roles**: `RECEPTIONIST` (assigned to the follow-up's clinic), `ADMIN`, or `PATIENT` (their own follow-up only). Doctors are refused.

**Request**

```json
{
  "appointmentId": "uuid",
  "substitutedDoctorReason": "Dr Haddad is on sabbatical until December."
}
```

`substitutedDoctorReason` is required **only** when the appointment's doctor differs from the recommending doctor, and may only be supplied by a receptionist or administrator.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Linked; status becomes `SCHEDULED`; a `SCHEDULED` notification is written | — |
| `400` | Appointment belongs to a different patient | `followUps.appointment_patient_mismatch` |
| `400` | Different doctor with no reason supplied | `followUps.substitution_reason_required` |
| `403` | A patient attempting a doctor substitution (FR-028b) | `followUps.patient_substitution_forbidden` |
| `403` | A doctor, or a receptionist outside their assigned clinics | `auth.forbidden` |
| `409` | Follow-up is not `PENDING` | `followUps.invalid_transition` |
| `409` | That appointment already satisfies another follow-up | `followUps.appointment_already_linked` |
| `404` | Follow-up or appointment not visible | `followUps.not_found` |

Booking the appointment itself is unchanged Phase 2 behavior; this route only links an appointment that already exists (Assumptions).

---

## `PATCH /follow-ups/:followUpId/dismiss`

Withdraw a recommendation without booking it (FR-030).

**Roles**: `DOCTOR` (the recommending doctor only) or `ADMIN`. **Receptionists are refused** — withdrawing a follow-up is a clinical judgment.

**Request**: `{ "reason": "Patient recovered fully; review no longer indicated." }` — required.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Status becomes `CANCELLED`; reason and actor retained; a `CANCELLED` notification is written | — |
| `400` | Missing or blank reason | `validation.followUps.dismissal_reason_required` |
| `403` | Receptionist, patient, or a doctor other than the recommending one | `auth.forbidden` |
| `409` | Follow-up is not `PENDING` | `followUps.invalid_transition` |
| `404` | Not visible | `followUps.not_found` |

`CANCELLED` is terminal. A dismissed recommendation is not revived by later booking.

---

## `GET /follow-ups/:followUpId`

Read one follow-up.

**Roles**: the follow-up's patient, its recommending doctor, a receptionist assigned to its clinic, or an administrator. Everyone else receives `404`.

**Audited**: yes — `@AuditsClinicalAccess('FOLLOW_UP')`, since the reason field carries clinical content.

---

## Behavior with no HTTP surface

Two behaviors in this feature are reachable only through internal paths and are specified in [internal-services.md](./internal-services.md):

**Appointment cancellation reverts a linked follow-up to `PENDING`** (FR-029). When `PATCH /appointments/:id/cancel` — the existing Phase 2 route, unchanged in shape — cancels an appointment that satisfies a follow-up, the follow-up returns to the pending queue inside the same transaction. The appointment response is unaffected; the effect is observable by re-reading `GET /follow-ups/pending`.

**Due reminders are emitted by a scheduled scan** (FR-031a, FR-031b). No endpoint triggers them. A cron job invokes `FollowUpReminderService.emitDueReminders(now)` every 5 minutes; tests call that method directly with an explicit `now` rather than waiting on wall time.
