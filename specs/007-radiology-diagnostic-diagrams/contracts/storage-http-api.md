# Contract: Storage HTTP API

**Feature**: `007-radiology-diagnostic-diagrams` | Base prefix: `/api/v1`

All routes require a Bearer access token. Error bodies use the existing `HttpExceptionFilter` envelope. None of these routes are clinical reads, so they are not audited (Decision 6).

**Non-disclosure**: a caller who may not upload or confirm for the patient parsed from the key, or for the `patientId` in the body, receives `404` and `storage.object_not_found`. The handler does not call RustFS in that case. A patient calling either route is `403` from `RolesGuard` (`auth.forbidden`) because the role itself is disallowed.

---

## `POST /storage/upload-permissions`

Issue a 15-minute permission to `PUT` one new object (FR-001 through FR-006).

**Roles**: `DOCTOR`, `ADMIN`, or `RECEPTIONIST` scoped to the patient.

**Request**

```json
{
  "patientId": "uuid",
  "category": "RADIOLOGY",
  "mimeType": "image/jpeg",
  "sizeBytes": 204800,
  "displayName": "scans/right-knee.jpg"
}
```

`category` is `RADIOLOGY` or `LAB_TEST`. `mimeType` is `image/jpeg`, `image/png`, or `application/pdf`. `sizeBytes` is an integer from 1 through `STORAGE_MAX_FILE_SIZE_BYTES` (default 52,428,800). `displayName` is required; the server strips folder separators and control characters and returns the cleaned label. It does not store it.

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `201` | Permission issued | — |
| `400` | Bad MIME, size, category, or display name; unknown property | `validation.*` or `storage.invalid_mime_type`, `storage.file_too_large`, `storage.display_name_invalid` |
| `403` | Caller role cannot upload | `auth.forbidden` |
| `404` | Patient does not exist, is not a patient, or the receptionist has no non-cancelled appointment with them at an assigned clinic | `storage.object_not_found` |
| `503` | RustFS cannot be reached | `storage.unavailable` |

**Response body**

```json
{
  "storageKey": "radiology/{patientId}/{fileId}.jpg",
  "method": "PUT",
  "uploadUrl": "https://…",
  "headers": {
    "Content-Type": "image/jpeg",
    "Content-Length": "204800"
  },
  "displayName": "right-knee.jpg",
  "expiresAt": "2026-11-14T17:15:00.000Z"
}
```

The client must `PUT` the raw bytes to `uploadUrl` with exactly those headers. A different type or size, or a `PUT` after `expiresAt`, is rejected by RustFS and will not confirm.

---

## `POST /storage/files/confirm`

Confirm the object exists and matches the key's authorized type and size (FR-007).

**Roles**: same scope as upload for the patient encoded in the key.

**Request**

```json
{ "storageKey": "radiology/{patientId}/{fileId}.jpg" }
```

**Responses**

| Status | Condition | Message key |
|---|---|---|
| `200` | Object exists and MIME plus size match the key | — |
| `400` | Key is malformed | `storage.invalid_key` |
| `403` | Caller role cannot confirm | `auth.forbidden` |
| `404` | Out of scope, patient missing, or object absent | `storage.object_not_found` |
| `409` | Object exists but type or size differs | `storage.upload_mismatch` |
| `503` | RustFS cannot be reached | `storage.unavailable` |

**Response body**

```json
{
  "storageKey": "radiology/{patientId}/{fileId}.jpg",
  "category": "RADIOLOGY",
  "patientId": "uuid",
  "mimeType": "image/jpeg",
  "sizeBytes": 204800
}
```

There is no route that lists objects or downloads them. Download links are issued only with a radiology record.
