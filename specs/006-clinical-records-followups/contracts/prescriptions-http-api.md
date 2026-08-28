# Contract: Prescriptions HTTP API

**Feature**: `006-clinical-records-followups` | Base prefix: `/api/v1`

All routes require a Bearer access token. Unauthorized reads answer `404` with `prescriptions.not_found` rather than `403`, disclosing nothing (FR-019, Decision 8).

---

## `POST /medical-records/:recordId/prescriptions`

Issue a prescription against a clinical record (FR-015 through FR-018, FR-021).

**Roles**: `DOCTOR` — the authoring doctor of that record only (FR-015).

**Request**

```json
{
  "closingNote": "Review in two weeks if symptoms persist.",
  "items": [
    {
      "medicationName": "Amoxicillin 500mg",
      "dosage": "1 capsule",
      "frequency": "Three times daily",
      "durationDays": 7,
      "instructions": "Take with food."
    },
    {
      "medicationName": "Paracetamol 500mg",
      "dosage": "2 tablets",
      "frequency": "Every 6 hours as needed",
      "durationDays": 5
    }
  ]
}
```

`items` requires at least one entry (`@ArrayMinSize(1)`). Each item requires `medicationName`, `dosage`, `frequency`, and a positive integer `durationDays`; `instructions` is optional. `closingNote` is optional.

The same medication may appear twice — staggered dosing regimens are legitimate, so no uniqueness is applied to `medicationName`.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `201` | Issued, with all items, in one transaction | — |
| `400` | Empty `items`, missing item field, `durationDays` ≤ 0 or non-integer, unknown property | `validation.prescriptions.*` |
| `403` | Caller is a doctor but not the record's author | `auth.forbidden` |
| `404` | Record not visible to the caller | `prescriptions.record_not_found` |

**Atomicity**: validation at the boundary rejects every malformed payload before the service runs, and the create itself is a single nested-write transaction. No rejected request can leave an orphaned item behind, which is what SC-006 asserts across all invalid-input cases.

**Response body** (`PrescriptionView`)

```json
{
  "id": "uuid",
  "recordId": "uuid",
  "patientId": "uuid",
  "doctor": { "id": "uuid", "fullName": "…" },
  "clinicId": "uuid",
  "status": "ISSUED",
  "closingNote": "…",
  "issuedAt": "2026-08-27T10:12:00.000Z",
  "items": [
    { "position": 1, "medicationName": "Amoxicillin 500mg", "dosage": "1 capsule", "frequency": "Three times daily", "durationDays": 7, "instructions": "Take with food." }
  ]
}
```

---

## `GET /prescriptions/:prescriptionId`

Read one prescription in full (FR-019).

**Roles**: any authenticated role, scoped as below.

**Audited**: yes — `@AuditsClinicalAccess('PRESCRIPTION')`.

| Requester | Result |
|---|---|
| The prescription's patient | Full contents; **no audit entry** (FR-034 exception) |
| The issuing doctor | Full contents |
| Any doctor permitted to read that patient's history | Full contents |
| Administrator | Full contents |
| Receptionist assigned to the visit's clinic | Full contents — this is the handover path of user story 3 |
| Any other requester | `404`, disclosing nothing |

The receptionist exception here is deliberate and differs from the medical-history rule: FR-011 withholds *clinical history* from reception, while FR-019 explicitly grants them the prescription so it can be printed and handed over. Both are intentional and are asserted separately in the access-matrix test.

---

## `GET /medical-records/:recordId/prescriptions`

List every prescription on a record, including cancelled ones (FR-021).

**Roles and scope**: identical to reading the record itself.

**Audited**: yes.

Returns a plain array ordered by `issuedAt` ascending. Records rarely carry more than a handful of prescriptions, so this route is deliberately unpaginated.

---

## `PATCH /prescriptions/:prescriptionId/cancel`

Withdraw a prescription (FR-020).

**Roles**: `DOCTOR` (the issuing doctor) or `ADMIN`.

**Request**: `{ "reason": "Patient reported penicillin allergy after issue." }` — required.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Cancelled; reason and actor retained | — |
| `400` | Missing or blank reason | `validation.prescriptions.cancellation_reason_required` |
| `403` | A doctor who did not issue it | `auth.forbidden` |
| `409` | Already cancelled | `prescriptions.already_cancelled` |
| `404` | Not visible | `prescriptions.not_found` |

A cancelled prescription remains fully readable with all of its items and its cancellation reason. Neither prescriptions nor items are ever deletable (FR-020).
