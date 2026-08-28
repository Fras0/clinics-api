# Contract: Medical Records HTTP API

**Feature**: `006-clinical-records-followups` | Base prefix: `/api/v1`

All routes require a Bearer access token (the global `JwtAuthGuard` is secure-by-default; none of these are `@Public()`). Error bodies follow the existing envelope produced by `HttpExceptionFilter`:

```json
{
  "statusCode": 404,
  "message": "<localized>",
  "error": "NOT_FOUND",
  "timestamp": "2026-08-27T10:00:00.000Z",
  "path": "/api/v1/medical-records/…"
}
```

**Non-disclosure rule**: reads refused because the record belongs to someone else answer `404` with `medicalRecords.not_found`, never `403` (FR-012, Decision 8). Refusals that reveal nothing about a specific record — wrong role for the operation — answer `403`.

---

## `POST /medical-records`

Create the clinical record for a visit (FR-001, FR-002, FR-002a).

**Roles**: `DOCTOR` — and only the appointment's assigned doctor.

**Request**

```json
{
  "appointmentId": "uuid",
  "chiefComplaint": "Persistent dry cough for two weeks",
  "diagnosis": "Suspected post-viral cough",
  "clinicalNotes": "Chest clear on auscultation. Advised review if fever develops.",
  "vitals": {
    "temperatureCelsius": 37.2,
    "systolicMmHg": 124,
    "diastolicMmHg": 78,
    "pulseBpm": 72,
    "respiratoryRatePerMin": 16,
    "oxygenSaturationPct": 98,
    "weightKg": 71.5,
    "heightCm": 176.0
  }
}
```

`chiefComplaint` is the only required clinical field. `diagnosis`, `clinicalNotes`, and `vitals` are each optional, and every measurement inside `vitals` is independently optional (FR-001, FR-005). Unknown properties anywhere in the body are rejected by the global pipe's `whitelist`, which is how FR-005b's closed measurement set is enforced.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `201` | Created | — |
| `400` | Missing/blank `chiefComplaint`, out-of-range vital, non-numeric vital, unknown property | `validation.*` |
| `403` | Caller is not the appointment's assigned doctor | `auth.forbidden` |
| `409` | Appointment is `SCHEDULED`, `CANCELLED`, or `NO_SHOW` | `medicalRecords.visit_not_recordable` |
| `409` | A record already exists for this appointment | `medicalRecords.already_recorded` |
| `409` | Past the creation deadline with no grant | `medicalRecords.creation_deadline_passed` |
| `404` | Appointment not visible to this doctor | `medicalRecords.appointment_not_found` |

**Response body** (`MedicalRecordView`)

```json
{
  "id": "uuid",
  "appointmentId": "uuid",
  "patientId": "uuid",
  "doctorId": "uuid",
  "clinicId": "uuid",
  "visitDate": "2026-08-27",
  "chiefComplaint": "…",
  "diagnosis": "…",
  "clinicalNotes": "…",
  "vitals": { "temperatureCelsius": 37.2, "…": null },
  "lateEntry": false,
  "addenda": [],
  "revisionCount": 0,
  "createdAt": "2026-08-27T10:04:11.000Z"
}
```

`visitDate` is rendered in the clinic's local timezone (FR-033). Absent measurements appear as `null`, never as `0`.

---

## `PATCH /medical-records/:recordId`

Amend a record within the amendment window (FR-006, FR-007).

**Roles**: `DOCTOR` — the authoring doctor only.

**Request**: any subset of `chiefComplaint`, `diagnosis`, `clinicalNotes`, `vitals`. An empty body is a `400`.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Amended; a revision holding the previous content is written in the same transaction | — |
| `400` | Empty body, or any validation failure as for create | `validation.*` |
| `403` | Caller is not the authoring doctor | `auth.forbidden` |
| `409` | Amendment window has closed | `medicalRecords.amendment_window_closed` |
| `404` | Record not visible | `medicalRecords.not_found` |

The `409` body deliberately points the caller at the addendum route, since FR-007a makes that the supported path for late corrections.

---

## `POST /medical-records/:recordId/addenda`

Append a dated addendum after the window has closed (FR-007a, FR-007b).

**Roles**: `DOCTOR` — the authoring doctor only.

**Request**: `{ "body": "Culture returned negative on 2026-09-02." }` — required, non-blank.

**Responses**: `201` created; `403` if not the author; `404` if not visible; `400` on blank body.

Permitted at any time, including inside the amendment window — an addendum is always additive and never supersedes content.

---

## `GET /medical-records/:recordId`

Read one record with its addenda and revision count.

**Roles**: any authenticated role, subject to the read scope of FR-008 through FR-012.

**Audited**: yes — `@AuditsClinicalAccess('MEDICAL_RECORD')`.

| Requester | Result |
|---|---|
| The record's patient | Full content; **no audit entry** (FR-034 exception) |
| A treating doctor | Full content |
| Administrator | Full content |
| Receptionist | `404` — receptionists never receive clinical content (FR-011) |
| Any other patient or untreating doctor | `404`, disclosing nothing (FR-012) |

---

## `GET /medical-records/:recordId/revisions`

Read the amendment history of a record (FR-007, SC-005).

**Roles**: same scope as reading the record itself.

**Audited**: yes.

Returns revisions in ascending `revisionNumber` order, each carrying the full superseded content plus `amendedById` and `amendedAt`. Replaying them alongside the current record reconstructs every version ever stored, which is exactly what SC-005 asserts.

---

## `GET /patients/:patientId/medical-history`

The paginated visit history (FR-008 through FR-014).

**Roles**: any authenticated role, scoped as below.

**Audited**: yes — `@AuditsClinicalAccess('MEDICAL_HISTORY')`.

**Query**: extends the existing `PaginationQueryDto` — `page` (default 1), `pageSize` (default 20, max 100, over-cap **rejected** not clamped per FR-013).

**Scoped results**

| Requester | Result |
|---|---|
| The patient themselves | Full clinical history; no audit entry |
| A treating doctor | Full clinical history including other doctors' entries (FR-009) |
| Administrator | Full clinical history (FR-010) |
| Receptionist assigned to the clinic | **Non-clinical view only**: `visitDate`, `doctor`, `clinic`, `appointmentStatus` — no complaint, diagnosis, notes, vitals, or prescriptions (FR-011) |
| Untreating doctor, other patients | `404` (FR-012) |

**Response** — the standard `Page<T>` envelope:

```json
{
  "items": [
    {
      "recordId": "uuid",
      "appointmentId": "uuid",
      "visitDate": "2026-08-27",
      "doctor": { "id": "uuid", "fullName": "…" },
      "clinic": { "id": "uuid", "name": "…" },
      "chiefComplaint": "…",
      "diagnosis": "…",
      "clinicalNotes": "…",
      "vitals": { "…": null },
      "lateEntry": false,
      "prescriptions": [ { "id": "uuid", "issuedAt": "…", "status": "ISSUED", "itemCount": 2 } ]
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 137
}
```

Ordered most recent first (FR-008). A patient with no visits receives `items: []` and `total: 0` with a `200`, never a `404` (FR-014).

---

## `POST /appointments/:appointmentId/late-entry-grant`

Authorize a past-deadline record (FR-002a).

**Roles**: `ADMIN` only.

**Request**: `{ "reason": "Doctor was on emergency leave; notes reconstructed from paper chart." }`

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `201` | Grant issued | — |
| `409` | A grant already exists for this appointment | `medicalRecords.late_entry_grant_exists` |
| `409` | Appointment already has a record | `medicalRecords.already_recorded` |
| `400` | Appointment is still within the deadline, so no grant is needed | `medicalRecords.late_entry_not_required` |
| `404` | No such appointment | `medicalRecords.appointment_not_found` |

The grant is single-use and unique per appointment, so it cannot become a standing exemption. The doctor's subsequent `POST /medical-records` consumes it and permanently marks the record `lateEntry: true`.
