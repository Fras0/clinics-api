# Contract: Doctor Day HTTP API

**Feature**: `008-dashboards-analytics` | Base prefix: `/api/v1`

All routes require a Bearer access token. None are `@Public()`. Error bodies use the existing envelope from `HttpExceptionFilter`.

```json
{
  "statusCode": 400,
  "message": "<localized>",
  "error": "VALIDATION_ERROR",
  "timestamp": "2026-11-23T10:00:00.000Z",
  "path": "/api/v1/dashboards/doctor/daily"
}
```

Validation failures from the global pipe return `message` as an array of localized strings. Domain errors return `message` as one localized string.

---

## `GET /dashboards/doctor/daily`

The signed-in doctor's day (FR-001 through FR-011).

**Roles**: `DOCTOR`. Every other role receives `403` and `auth.forbidden`. The handler does not run.

**Query**

| Param | Required | Rule |
|---|---|---|
| `date` | no | `YYYY-MM-DD`, a real calendar date. Omitted means each clinic's own today |

Any other query parameter, including `doctorId` or `forceRefresh`, is `400` (`forbidNonWhitelisted`).

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Day assembled, including an empty day | — |
| `400` | `date` is not a real calendar date | `validation.dashboards.date` |
| `403` | Role is not `DOCTOR` | `auth.forbidden` |

**Response body**

```json
{
  "clinics": [
    {
      "clinicId": "uuid",
      "clinicName": "Nile Clinic",
      "timezone": "Africa/Cairo",
      "date": "2026-11-23"
    }
  ],
  "summary": {
    "total": 12,
    "remaining": 4,
    "inProgress": 1,
    "completed": 5,
    "cancelled": 1,
    "noShow": 1,
    "distinctPatients": 10,
    "distinctPatientsSeen": 6
  },
  "currentAppointment": null,
  "additionalOpenAppointments": [],
  "upcomingAppointments": [],
  "missingRecords": [],
  "stillOpenRecords": [],
  "pastDeadlineCount": 0,
  "generatedAt": "2026-11-23T08:00:00.000Z"
}
```

`clinics` lists only clinics named by the clarification rule. `date` on each entry is the applied local date. Counts cover every included visit once, including when two clinics show different dates.

A queue object (`currentAppointment`, and each item of `additionalOpenAppointments` and `upcomingAppointments`):

```json
{
  "appointmentId": "uuid",
  "patientId": "uuid",
  "patientName": "Sara Adel",
  "clinicId": "uuid",
  "clinicName": "Nile Clinic",
  "startsAt": "2026-11-23T07:00:00.000Z",
  "endsAt": "2026-11-23T07:30:00.000Z",
  "status": "SCHEDULED",
  "hasClinicalRecord": false,
  "awaitingStart": true
}
```

`status` is the Prisma enum. `awaitingStart` is `true` only when `status` is `SCHEDULED` and `startsAt` is at or before the server's `now`.

A missing-record object (`missingRecords` and `stillOpenRecords`):

```json
{
  "appointmentId": "uuid",
  "patientId": "uuid",
  "patientName": "Sara Adel",
  "clinicId": "uuid",
  "clinicName": "Nile Clinic",
  "startsAt": "2026-11-23T07:00:00.000Z",
  "status": "COMPLETED",
  "recordingDeadline": "2026-11-26T07:30:00.000Z",
  "pastDeadline": false
}
```

Empty lists are `[]`, not omitted. `currentAppointment` is `null` when no visit is in progress. The body has no `chiefComplaint`, `diagnosis`, `clinicalNotes`, `vitals`, or prescription fields.

A second `200` within 60 seconds, with no bump of this doctor's generation, may return the same `generatedAt` and the same body. After a bump, the next `200` matches the visits and has a new `generatedAt`.
