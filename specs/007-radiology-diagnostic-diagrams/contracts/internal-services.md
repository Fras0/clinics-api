# Contract: Internal Services

**Feature**: `007-radiology-diagnostic-diagrams`

Public methods other modules may call, and the pure functions unit tests target. Controllers are the only HTTP edge. No module outside `storage` imports the AWS SDK.

## `StorageModule`

Global enough for `RadiologyModule` to import. Not registered `@Global()` unless `AppModule` wiring is simpler that way; prefer an explicit import so radiology's dependency is visible.

### `StorageService`

| Method | Behavior |
|---|---|
| `createUploadPermission(input, auth)` | Scope check, clean display name, build key, presign `PUT`, return the permission view. Does not write PostgreSQL |
| `confirm(storageKey, auth)` | Parse key, scope check, `HeadObject`, compare MIME and size |
| `createDownloadUrl(record)` | Presign `GET` using the record's key, MIME, and cleaned display name. No auth argument: callers have already authorized the read |

`onModuleInit` ensures the bucket and CORS. Failure throws and stops boot.

### `ObjectStorage` (adapter)

Implemented by `RustfsObjectStorage`. Unit tests substitute a fake. The integration suite uses the real adapter against Testcontainers.

```text
presignPut({ key, mimeType, sizeBytes, expiresInSeconds }) → { url, headers, expiresAt }
presignGet({ key, mimeType, downloadFileName, expiresInSeconds }) → { url, expiresAt }
head(key) → { mimeType, sizeBytes } | absent
ensureBucket({ name, corsOrigins })
```

### Pure functions (`storage-key.ts`, `display-name.ts`, `content-disposition.ts`)

- `buildStorageKey({ category, patientId, fileId, mimeType })`
- `parseStorageKey(key)` → `{ category, patientId, fileId, ext }` or invalid
- `extensionForMime(mimeType)`
- `cleanDisplayName(raw)` → cleaned string or invalid (empty, or over 255 after cleaning)
- `contentDisposition(displayName)` → header value with ASCII fallback and UTF-8 `filename*`

No Nest imports in these files.

## `RadiologyModule`

Imports `StorageModule`, `PrismaModule`, and the audit context.

### `RadiologyService`

| Method | Behavior |
|---|---|
| `attach(input, auth)` | Verify key prefix, `confirm`-equivalent head, insert `AVAILABLE` row. Maps unique conflict to `already_attached` |
| `list(patientId, query, auth)` | Scope, page, attach a fresh download URL per row. Sets the audit subject patient |
| `replaceImpression(recordId, impression, auth)` | Author or admin. Transaction: revision of previous value, then update |
| `setStatus(recordId, status, auth)` | Author or admin. Flips `AVAILABLE` / `ARCHIVED` only |

### `radiology-access.ts`

```text
listScope(subject) → 'all' | 'authored-only' | 'none'
canMutate(subject, record) → boolean
```

`subject` carries `role`, `userId`, and `isTreatingDoctor`. The service loads `isTreatingDoctor` with the appointment predicate before calling the pure function. No Nest imports.

## `DiagnosticDiagramsModule`

Does not import `StorageModule`.

### `DiagnosticDiagramsService`

| Method | Behavior |
|---|---|
| `create(input, now, auth)` | `assertDiagram(input, now)`, then one transaction for the header and children |
| `list(patientId, query, auth)` | Same scope rules as radiology. Line points ordered by `measuredAt` ascending. Items by `sortOrder` |

`now` is `new Date()` at the controller. Tests of the pure rules do not go through HTTP.

### `diagram-rules.ts`

```text
assertDiagram(input, now) → void | throws a typed validation failure
```

Covers future `recordedAt`, point after `recordedAt`, duplicate instants, duplicate labels, empty series, radar shorter than 3, inverted bands, blank unit, and the 500 cap. Class-validator covers types, lengths, and UUID shape before this runs. The constraint class delegates here so the failure still leaves the pipe as `400`.

## Audit

No new interceptor. Controllers add:

```text
@AuditsClinicalAccess('RADIOLOGY_RECORD')
@AuditsClinicalAccess('DIAGNOSTIC_DIAGRAM')
```

`ClinicalAuditResource` in `clinical-audit.decorator.ts` gains those two literals. Services call `ClinicalAuditContext.setSubjectPatient` before returning, including on the refusal path when the patient id is already known, so a refused read still records the subject.

## Configuration

`env.schema.ts` gains the `STORAGE_*` variables listed in [plan.md](../plan.md). `configuration.ts` exposes them as a `storage` block. Production rejection of `rustfsadmin` is a Zod `superRefine` on the env object, so the process never reaches Nest if it fails.

## What this feature does not call

Redis, the scheduler, follow-ups, prescriptions, or medical-record writes. Reading `Appointment` and `ReceptionistClinicAssignment` is allowed. User role checks use `User.role`.
