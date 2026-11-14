# Contract: Diagnostic Diagrams HTTP API

**Feature**: `007-radiology-diagnostic-diagrams` | Base prefix: `/api/v1`

Bearer token required. The list route uses `@AuditsClinicalAccess('DIAGNOSTIC_DIAGRAM')`. Create does not. There is no update or delete route. A `PATCH` or `DELETE` against a diagram id is `404`.

**Non-disclosure**: same rule as radiology. Out-of-scope reads are `404` `diagrams.not_found`. Wrong role is `403` `auth.forbidden`.

Times are ISO-8601 instants with `Z` or a numeric offset. A value without an offset is `400`.

---

## `POST /diagnostic-diagrams`

Record one immutable chart (FR-023 through FR-028).

**Roles**: `DOCTOR` or `ADMIN`, for any existing patient.

**Line chart**

```json
{
  "patientId": "uuid",
  "testName": "Fasting glucose",
  "category": "LINE_CHART",
  "unit": "mmol/L",
  "recordedAt": "2026-11-14T08:00:00.000Z",
  "referenceBand": { "lower": 3.9, "upper": 5.6 },
  "points": [
    { "measuredAt": "2026-11-01T08:00:00.000Z", "value": 5.4 },
    { "measuredAt": "2026-11-14T08:00:00.000Z", "value": 6.1 }
  ]
}
```

`referenceBand` is optional. Each `measuredAt` must be unique and at or before `recordedAt`. `recordedAt` must not be in the future. At least one point. At most 500.

**Bar chart**

```json
{
  "patientId": "uuid",
  "testName": "Lipid panel",
  "category": "BAR_CHART",
  "unit": "mg/dL",
  "recordedAt": "2026-11-14T08:00:00.000Z",
  "items": [
    { "label": "LDL", "value": 128, "referenceBand": { "lower": 0, "upper": 100 } },
    { "label": "HDL", "value": 52 }
  ]
}
```

At least one item. Labels unique, 1–80 characters. Per-item `referenceBand` is optional. `referenceBand` on the root is rejected for bar and radar (unknown-property whitelist, or `diagrams.band_not_allowed` if it is a known field sent on the wrong kind).

**Radar chart**

Same body as a bar chart with `"category": "RADAR_CHART"` and at least three items.

`unit` is optional, plain text, at most 40 characters after trim. Blank becomes null.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `201` | Stored | — |
| `400` | Shape, counts, duplicate label, duplicate instant, point after `recordedAt`, future `recordedAt`, inverted band, over 500, unit too long | `validation.*` or `diagrams.invalid_dataset` |
| `403` | Patient or receptionist | `auth.forbidden` |
| `404` | `patientId` is not a patient | `diagrams.not_found` |

**Response body**

The stored chart. Line `points` are ordered oldest `measuredAt` first, even if the request sent them newest first. Bar and radar `items` stay in submission order. `referenceBand` is omitted when absent. `unit` is omitted when null.

```json
{
  "id": "uuid",
  "patientId": "uuid",
  "authorId": "uuid",
  "testName": "Fasting glucose",
  "category": "LINE_CHART",
  "unit": "mmol/L",
  "recordedAt": "2026-11-14T08:00:00.000Z",
  "referenceBand": { "lower": 3.9, "upper": 5.6 },
  "points": [
    { "measuredAt": "2026-11-01T08:00:00.000Z", "value": 5.4 },
    { "measuredAt": "2026-11-14T08:00:00.000Z", "value": 6.1 }
  ]
}
```

Numeric values are JSON numbers. Trailing zeros are not significant.

---

## `GET /patients/:patientId/diagnostic-diagrams`

Page charts, newest `recordedAt` first (FR-029 through FR-031).

**Query**

| Param | Rule |
|---|---|
| `page`, `pageSize` | `PaginationQueryDto`. Over 100 is `400` |
| `category` | Optional. `LINE_CHART`, `BAR_CHART`, or `RADAR_CHART`. Omitted returns every kind |

**Scope**: identical to the radiology list (patient, administrator, treating doctor, author-only doctor, otherwise `404`). A receptionist is `403`.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Page. Empty page when the caller may list and nothing matches | — |
| `400` | Bad category or page size | `validation.*` |
| `403` | Receptionist | `auth.forbidden` |
| `404` | Patient missing, or a doctor with no treating relationship and no authored chart | `diagrams.not_found` |

Each item uses the same body as the create response. Line points are oldest first.
