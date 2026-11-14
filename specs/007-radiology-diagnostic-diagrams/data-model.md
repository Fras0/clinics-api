# Data Model: Radiology Files & Diagnostic Diagrams

**Feature**: `007-radiology-diagnostic-diagrams` | **Date**: 2026-11-14

Five new models and three new enums, in one migration. Identifiers are `@db.Uuid` with `@default(dbgenerated("gen_random_uuid()"))`, instants are `timestamptz`, and chart numbers are `Decimal(12, 4)`, matching `prisma/schema.prisma`. File bytes are not a table. The object key is the file's identity in RustFS (Decision 2).

## Entity overview

| Model | Purpose | Spec entity | Mutability |
|---|---|---|---|
| `RadiologyRecord` | One verified radiology file for one patient | Radiology Record | Impression text and status only |
| `RadiologyImpressionRevision` | Previous impression text | Impression Revision | Append-only |
| `DiagnosticDiagram` | Chart header | Diagnostic Diagram | Immutable |
| `LineChartPoint` | One line-chart measurement | (part of Diagnostic Diagram) | Immutable |
| `ChartItem` | One bar or radar entry, in submission order | (part of Diagnostic Diagram) | Immutable |

`ClinicalAccessAudit` is unchanged. New resource names `RADIOLOGY_RECORD` and `DIAGNOSTIC_DIAGRAM` fit the existing `VarChar(64)` column.

There is no `StoredFile` and no upload-permission row.

## New enums

```prisma
enum ScanType {
  XRAY
  MRI
  CT_SCAN
  ULTRASOUND
}

enum RadiologyFileStatus {
  AVAILABLE
  ARCHIVED
}

enum DiagramCategory {
  LINE_CHART
  BAR_CHART
  RADAR_CHART
}
```

`StorageCategory` (`RADIOLOGY`, `LAB_TEST`) is a TypeScript union used to build keys. It is not a Prisma enum, because lab-test files have no row.

## RadiologyRecord

| Field | Type | Rule |
|---|---|---|
| `id` | Uuid | Primary key |
| `patientId` | Uuid | FK → `User`. The user must have role `PATIENT` at write time |
| `authorId` | Uuid | FK → `User`. The doctor or administrator who attached the file |
| `scanType` | `ScanType` | Required |
| `bodyPart` | `VarChar(100)` | Trimmed, length 1–100 |
| `displayName` | `VarChar(255)` | Cleaned label supplied at attach |
| `mimeType` | `VarChar(64)` | `image/jpeg`, `image/png`, or `application/pdf` |
| `fileSizeBytes` | `Int` | `> 0` and `<= STORAGE_MAX_FILE_SIZE_BYTES` |
| `storageKey` | `VarChar(256)` | Unique. Must equal `radiology/{patientId}/{uuid}.{ext}` |
| `status` | `RadiologyFileStatus` | Default `AVAILABLE` |
| `impression` | `VarChar(4000)?` | Null when omitted or cleared |
| `createdAt` | `Timestamptz` | This is the API `recordedAt` |

Indexes: `@@unique([storageKey])`, `@@index([patientId, createdAt(sort: Desc)])`, `@@index([authorId])`.

Hand-written `CHECK`s in the migration (Prisma cannot express them):

- `file_size_bytes > 0`
- `mime_type IN ('image/jpeg', 'image/png', 'application/pdf')`
- `char_length(btrim(body_part)) BETWEEN 1 AND 100`
- `char_length(display_name) BETWEEN 1 AND 255`

`onDelete: Cascade` on `patientId` and `authorId`, matching `MedicalRecord`. This feature adds no delete path of its own.

### Status

```text
AVAILABLE → ARCHIVED
ARCHIVED  → AVAILABLE
```

No other status exists. Archive does not delete the object or hide the row.

## RadiologyImpressionRevision

| Field | Type | Rule |
|---|---|---|
| `id` | Uuid | Primary key |
| `recordId` | Uuid | FK → `RadiologyRecord` |
| `impression` | `VarChar(4000)?` | The value before the replacement, including null |
| `authorId` | Uuid | Who replaced it |
| `createdAt` | `Timestamptz` | When |

`@@index([recordId, createdAt])`. Written only inside the transaction that updates `RadiologyRecord.impression`. The create path does not write a revision. No update or delete method exists.

## DiagnosticDiagram

| Field | Type | Rule |
|---|---|---|
| `id` | Uuid | Primary key |
| `patientId` | Uuid | FK → `User` (role `PATIENT`) |
| `authorId` | Uuid | FK → `User` (doctor or administrator) |
| `testName` | `VarChar(120)` | Required, trimmed |
| `category` | `DiagramCategory` | Required |
| `unit` | `VarChar(40)?` | Null when omitted or blank |
| `recordedAt` | `Timestamptz` | `<= now`. Offset required on input |
| `referenceLower` | `Decimal(12, 4)?` | Line charts only; paired with `referenceUpper` |
| `referenceUpper` | `Decimal(12, 4)?` | Line charts only |
| `createdAt` | `Timestamptz` | Insert time. Not the clinical recorded time |

`@@index([patientId, recordedAt(sort: Desc)])`, `@@index([patientId, category, recordedAt(sort: Desc)])`, `@@index([authorId])`.

Hand-written `CHECK`s:

- `reference_lower IS NULL = reference_upper IS NULL`
- `reference_lower IS NULL OR reference_lower <= reference_upper`
- `category = 'LINE_CHART' OR (reference_lower IS NULL AND reference_upper IS NULL)`

## LineChartPoint

| Field | Type | Rule |
|---|---|---|
| `id` | Uuid | Primary key |
| `diagramId` | Uuid | FK → `DiagnosticDiagram` (`onDelete: Cascade` so a failed transaction cannot orphan; the application never deletes a committed diagram) |
| `measuredAt` | `Timestamptz` | `<=` parent `recordedAt`. Unique per diagram |
| `value` | `Decimal(12, 4)` | Finite by type |

`@@unique([diagramId, measuredAt])`. Parent category must be `LINE_CHART`. The service inserts points only for that category. A `CHECK` cannot see the parent category without a trigger; the service writes both in one transaction and tests cover a line diagram never receiving `ChartItem` rows.

Reads order by `measuredAt ASC` (FR-030). Stored insertion order is not preserved and does not need to be.

## ChartItem

| Field | Type | Rule |
|---|---|---|
| `id` | Uuid | Primary key |
| `diagramId` | Uuid | FK → `DiagnosticDiagram` |
| `label` | `VarChar(80)` | Trimmed, non-empty, unique per diagram |
| `value` | `Decimal(12, 4)` | Finite |
| `referenceLower` | `Decimal(12, 4)?` | Paired with `referenceUpper` |
| `referenceUpper` | `Decimal(12, 4)?` | `>= referenceLower` when both set |
| `sortOrder` | `Int` | Zero-based submission index |

`@@unique([diagramId, label])`, `@@unique([diagramId, sortOrder])`. Same pair `CHECK` as the line band. Reads order by `sortOrder ASC`. Used for `BAR_CHART` (at least 1) and `RADAR_CHART` (at least 3). The 500 cap counts points or items and is enforced before insert.

## Storage key (not a table)

```text
{category}/{patientId}/{fileId}.{ext}

category: "radiology" | "lab_test"
patientId, fileId: lowercase UUID
ext: "jpg" | "png" | "pdf"
```

Examples:

```text
radiology/6f1e7c2a-1b2c-4d3e-8f90-a1b2c3d4e5f6/9c0b1a22-3d4e-4f5a-b6c7-d8e9f0a1b2c3.jpg
lab_test/6f1e7c2a-1b2c-4d3e-8f90-a1b2c3d4e5f6/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.pdf
```

A radiology attach parses the key and requires category `radiology` and the same `patientId` as the body before it calls `HeadObject`.

## Validation enforced outside the database

| Rule | Where |
|---|---|
| MIME allow-list, size `> 0` and `<= max`, display-name cleaning | DTO + `display-name.ts`, re-checked against `HeadObject` at attach |
| Receptionist clinic scope, treating-doctor predicate | Service query, same appointment rule as prescriptions |
| Point `measuredAt <= recordedAt`, `recordedAt <= now`, radar count `>= 3`, max 500, blank unit becomes null | `diagram-rules.ts`, called from the DTO constraint so it fails in the validation pipe |
| Download filename encoding | `content-disposition.ts` at presign time |
| Object bytes, type, and size match | `HeadObject` in RustFS, not a column |

## State and write rules

- Radiology create and impression replace run in `PrismaService.runInTransaction`.
- Diagram header, points, and items are one transaction. A rule failure inserts nothing.
- Unique violation on `storageKey` maps to `409 radiology.already_attached`.
- Unique violation on `(diagramId, measuredAt)` or `(diagramId, label)` is a server fault only if the boundary check was skipped; the boundary check rejects those cases as `400` first.
- No application method updates a diagram or deletes an object, a record, a revision, a point, or an item.
