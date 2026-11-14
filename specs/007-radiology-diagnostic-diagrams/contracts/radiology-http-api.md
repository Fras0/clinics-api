# Contract: Radiology HTTP API

**Feature**: `007-radiology-diagnostic-diagrams` | Base prefix: `/api/v1`

Bearer token required. List reads use `@AuditsClinicalAccess('RADIOLOGY_RECORD')`. Attach, impression replace, and archive do not. Error envelope matches `HttpExceptionFilter`.

**Non-disclosure**: a read the caller must not see answers `404` `radiology.not_found`. `RolesGuard` still answers `403` `auth.forbidden` when the role cannot perform the operation at all (patient or receptionist attaching; receptionist listing).

---

## `POST /radiology-records`

Attach one confirmed radiology object (FR-011 through FR-015).

**Roles**: `DOCTOR` or `ADMIN`. Any existing patient. The caller becomes `authorId`.

**Request**

```json
{
  "patientId": "uuid",
  "storageKey": "radiology/{patientId}/{fileId}.jpg",
  "scanType": "XRAY",
  "bodyPart": "Right knee",
  "displayName": "right-knee.jpg",
  "mimeType": "image/jpeg",
  "sizeBytes": 204800,
  "impression": "No fracture seen."
}
```

`scanType` is `XRAY`, `MRI`, `CT_SCAN`, or `ULTRASOUND`. `impression` is optional, at most 4,000 characters. Blank impression is stored as null. `displayName` is cleaned the same way as on upload. The key must be category `radiology` and the same `patientId`. The service calls `HeadObject` and requires the stored MIME and size to equal the body.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `201` | Record stored as `AVAILABLE` | — |
| `400` | Validation failed | `validation.*` |
| `403` | Role cannot attach | `auth.forbidden` |
| `404` | Patient is not a patient, or the object is absent | `radiology.not_found` or `storage.object_not_found` |
| `409` | Key is `lab_test`, is for another patient, or MIME/size differ | `radiology.wrong_file` or `storage.upload_mismatch` |
| `409` | This key already has a record, including a concurrent loser | `radiology.already_attached` |
| `503` | RustFS cannot be reached. No row is written | `storage.unavailable` |

**Response body** (`RadiologyRecordView` without a download link; the caller did not perform a read)

```json
{
  "id": "uuid",
  "patientId": "uuid",
  "authorId": "uuid",
  "scanType": "XRAY",
  "bodyPart": "Right knee",
  "displayName": "right-knee.jpg",
  "mimeType": "image/jpeg",
  "sizeBytes": 204800,
  "status": "AVAILABLE",
  "impression": "No fracture seen.",
  "recordedAt": "2026-11-14T17:05:00.000Z"
}
```

---

## `GET /patients/:patientId/radiology-records`

Page the patient's records, newest `recordedAt` first (FR-018 through FR-022). Archived rows are included.

**Roles and scope**

| Caller | Result |
|---|---|
| The patient | All of their rows |
| `ADMIN` | All rows |
| Treating `DOCTOR` | All rows |
| Other `DOCTOR` | Only rows they authored. `404` when they authored none |
| A different `PATIENT` | `404` |
| `RECEPTIONIST` | `403` `auth.forbidden` (the role cannot read radiology) |

**Query**: `PaginationQueryDto` (`page` default 1, `pageSize` default 20, maximum 100). Over-cap `pageSize` is `400` `validation.pagination.page_size_max`.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Page, possibly empty for a patient with no rows who is allowed to see the list | — |
| `403` | Receptionist or other disallowed role | `auth.forbidden` |
| `404` | Patient missing, or a doctor who neither treats them nor authored a row | `radiology.not_found` |

A patient with no records who is allowed to list receives `200` and `items: []`, `total: 0` (FR-021). A doctor with no relationship does not.

**Response body**

```json
{
  "items": [
    {
      "id": "uuid",
      "patientId": "uuid",
      "authorId": "uuid",
      "scanType": "XRAY",
      "bodyPart": "Right knee",
      "displayName": "right-knee.jpg",
      "mimeType": "image/jpeg",
      "sizeBytes": 204800,
      "status": "ARCHIVED",
      "impression": "No fracture seen.",
      "recordedAt": "2026-11-14T17:05:00.000Z",
      "download": {
        "url": "https://…",
        "expiresAt": "2026-11-14T17:20:00.000Z"
      }
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1
}
```

`download` is a new presigned `GET` on every response. It is not stored. The object is served with the record's MIME and the cleaned display name, including after `ARCHIVED`. If RustFS cannot sign, the list fails with `503` `storage.unavailable` and no partial page is returned.

---

## `PATCH /radiology-records/:recordId/impression`

Replace the impression (FR-017).

**Roles**: the record's author, or `ADMIN`.

**Request**

```json
{ "impression": "Addendum: comparison with prior film unchanged." }
```

`impression` is required in the JSON and may be `""` or whitespace, which clears it. Max 4,000 characters. The previous value, including null, is inserted into `RadiologyImpressionRevision` in the same transaction.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Replaced | — |
| `400` | Over 4,000 characters | `validation.*` |
| `403` | Role cannot edit, or a doctor who can see the row but did not author it | `auth.forbidden` |
| `404` | No visible record | `radiology.not_found` |

A treating doctor who did not author the row receives `403`, because they are allowed to know the row exists and still may not edit it. A doctor with no relationship receives `404`.

The response is the updated `RadiologyRecordView` without a download link. Revisions are not a public list in this feature; they exist so a later read of history can be added without rewriting the row.

---

## `PATCH /radiology-records/:recordId/status`

Archive or restore (FR-016).

**Roles**: the author, or `ADMIN`.

**Request**

```json
{ "status": "ARCHIVED" }
```

`status` is `ARCHIVED` or `AVAILABLE`. Setting the status it already has succeeds and writes nothing else.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Updated | — |
| `400` | Unknown status | `validation.*` |
| `403` | Not the author and not an administrator | `auth.forbidden` |
| `404` | No visible record | `radiology.not_found` |

No `DELETE` route exists. A client `DELETE` receives Nest's `404`.
