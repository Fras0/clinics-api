# Contract: Admin Analytics HTTP API

**Feature**: `008-dashboards-analytics` | Base prefix: `/api/v1`

Auth and the error envelope match [doctor-day-http-api.md](./doctor-day-http-api.md).

---

## `GET /dashboards/admin/analytics`

Clinic activity for an inclusive date range (FR-012 through FR-025).

**Roles**: `ADMIN`. Every other role receives `403` and `auth.forbidden` before the handler runs. That refusal does not delete a stored copy.

**Query**

| Param | Required | Rule |
|---|---|---|
| `startDate` | yes | `YYYY-MM-DD`, a real calendar date |
| `endDate` | yes | `YYYY-MM-DD`, a real calendar date, on or after `startDate` |
| `clinicId` | no | UUID of an existing clinic. Omitted means the whole practice |
| `forceRefresh` | no | `true` or `false`. Omitted means `false`. Any other token is `400` |

The inclusive day count `(end - start) + 1` is at most 366. Any other query parameter is `400`.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Review assembled, including a range with zero visits | — |
| `400` | Missing date, impossible calendar date, bad UUID, bad `forceRefresh` | `validation.dashboards.*` |
| `400` | `endDate` is before `startDate` | `dashboards.range_inverted` |
| `400` | Inclusive length is more than 366 days | `dashboards.range_too_long` |
| `403` | Role is not `ADMIN` | `auth.forbidden` |
| `404` | `clinicId` matches no clinic | `dashboards.clinic_not_found` |

`dashboards.range_inverted` and `dashboards.range_too_long` are domain errors (`error` category `VALIDATION_ERROR`, HTTP 400). They are raised only after both dates parse.

**Response body**

```json
{
  "startDate": "2026-11-01",
  "endDate": "2026-11-30",
  "clinicId": null,
  "generatedAt": "2026-11-23T08:00:00.000Z",
  "overall": {
    "total": 10,
    "scheduled": 3,
    "inProgress": 1,
    "completed": 4,
    "cancelled": 2,
    "noShow": 0,
    "cancellationRate": 20,
    "bookedMinutes": 240,
    "availableMinutes": 480,
    "utilization": 50
  },
  "clinics": [
    {
      "clinicId": "uuid",
      "clinicName": "Nile Clinic",
      "isActive": true,
      "total": 10,
      "scheduled": 3,
      "inProgress": 1,
      "completed": 4,
      "cancelled": 2,
      "noShow": 0,
      "cancellationRate": 20,
      "bookedMinutes": 240,
      "availableMinutes": 480,
      "utilization": 50
    }
  ],
  "doctors": [
    {
      "doctorId": "uuid",
      "doctorName": "Dr. Hana Yusuf",
      "bookedMinutes": 90,
      "availableMinutes": 120,
      "utilization": 75
    }
  ],
  "popularStartTimes": [
    { "time": "09:00", "count": 4 },
    { "time": "09:30", "count": 4 },
    { "time": "10:00", "count": 1 }
  ]
}
```

`cancellationRate` and `utilization` are JSON numbers or `null`. `null` means not applicable (zero visits, or zero available minutes). A rate of one third is `33.3`. Two thirds is `66.7`. Utilization may be greater than `100`.

`clinicId` at the top is `null` when the query omitted it. `clinics` is ordered by `clinicName`, then `clinicId`. `doctors` is ordered by `utilization` descending, with `null` last, then `doctorName`, then `doctorId`. `popularStartTimes` is ordered by `count` descending, then `time` ascending, length at most 10. `time` is `HH:mm` in the visit's clinic.

The body has no `patientId`, `patientName`, or clinical field.

A repeat `200` for the same `startDate`, `endDate`, and clinic scope within 5 minutes, without `forceRefresh=true`, may return the same `generatedAt` even if visits changed. `forceRefresh=true` replaces that copy and returns a `generatedAt` from this request. Two scopes never share a copy.
