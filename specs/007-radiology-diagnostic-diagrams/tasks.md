---
description: "Task list for Radiology Files & Diagnostic Diagrams"
---

# Tasks: Radiology Files & Diagnostic Diagrams

**Input**: Design documents from `/specs/007-radiology-diagnostic-diagrams/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Test tasks are **mandatory** for this feature. Constitution IV (Test-First Development) is NON-NEGOTIABLE, and the plan names four red-first unit specs plus Testcontainers integration suites. Write each listed spec so it fails, then implement until it passes. Jest unit tests (`npm test`) never mock PostgreSQL or RustFS. Integration tests (`npm run test:integration`) use real `postgres:16` and real `rustfs/rustfs:1.0.5`. The S3 adapter may be faked only in a unit test; the presign round trip is never mocked.

**Organization**: Tasks are grouped by user story so each can be implemented, tested, and demonstrated independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (US1–US4)
- Every task names the exact file it touches

## Path Conventions

Single-project NestJS monolith. Source in `src/`, tests in `test/unit/` and `test/integration/`, schema in `prisma/`. Routes are served under the global `api/v1` prefix. There is no upload-intent table and no `jsonb` chart payload. File bytes never enter the Node process.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the object-store client, the local RustFS service, and the module folders this feature needs

- [X] T001 Install `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` as runtime dependencies via `npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner` and confirm both appear in `package.json` dependencies
- [X] T002 [P] Add a `rustfs` service to `docker-compose.yml` using image `rustfs/rustfs:1.0.5` (comment that the tag stays pinned; never `latest` or a `*-preview*` tag), container name `clinics-rustfs`, a named volume (do not bind-mount the data directory), ports `9000:9000` and `9001:9001`, and env `RUSTFS_ACCESS_KEY`, `RUSTFS_SECRET_KEY`, `RUSTFS_ADDRESS=:9000`, `RUSTFS_CONSOLE_ADDRESS=:9001`, `RUSTFS_VOLUMES=/data`. The health check must request `GET /health` on port 9000
- [X] T003 [P] Document the `STORAGE_*` development defaults from [quickstart.md](./quickstart.md) in `.env.example`, and note that `rustfsadmin` / `rustfsadmin` are legal only when `NODE_ENV` is `development` or `test`
- [X] T004 [P] Create empty directories `src/modules/storage/dto/`, `src/modules/radiology/dto/`, and `src/modules/diagnostic-diagrams/dto/`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Configuration, the one radiology-and-diagrams migration, the shared list/mutate predicate, audit resource names, and a real RustFS container for every suite that boots the API

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Configuration

- [X] T005 [P] Write failing unit spec `test/unit/storage-env.spec.ts` asserting `parseEnvironment` from `src/config/env.validation.ts` rejects `NODE_ENV=production` when `STORAGE_ACCESS_KEY` or `STORAGE_SECRET_KEY` equals `rustfsadmin`, and accepts those credentials when `NODE_ENV` is `development` or `test`
- [X] T006 Add the storage settings to `src/config/env.schema.ts` with a Zod `superRefine` on the object so production boot never reaches Nest when either credential is `rustfsadmin` (FR-010), until T005 passes. Variables: `STORAGE_ENDPOINT` (`z.url()`), `STORAGE_PUBLIC_ENDPOINT` (optional URL, default the endpoint), `STORAGE_REGION` (default `us-east-1`), `STORAGE_BUCKET` (non-empty string, default `clinics`), `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_FORCE_PATH_STYLE` (default `true`), `STORAGE_PRESIGN_EXPIRY_SECONDS` (positive int, default `900`), `STORAGE_MAX_FILE_SIZE_BYTES` (positive int, default `52428800`), `STORAGE_CORS_ORIGINS` (default `http://localhost:3000`). Development and test defaults must keep the existing suites parsable
- [X] T007 Map those variables onto a frozen `storage` block of `ApplicationConfiguration` in `src/config/configuration.ts` (`endpoint`, `publicEndpoint`, `region`, `bucket`, `accessKey`, `secretKey`, `forcePathStyle`, `presignExpirySeconds`, `maxFileSizeBytes`, `corsOrigins`)

### Database schema (one migration for all five models)

- [X] T008 Add enums `ScanType` (`XRAY`, `MRI`, `CT_SCAN`, `ULTRASOUND`), `RadiologyFileStatus` (`AVAILABLE`, `ARCHIVED`), and `DiagramCategory` (`LINE_CHART`, `BAR_CHART`, `RADAR_CHART`) to `prisma/schema.prisma` per [data-model.md](./data-model.md). Do not add a `StorageCategory` Prisma enum
- [X] T009 Add `RadiologyRecord` and `RadiologyImpressionRevision` to `prisma/schema.prisma` with the fields, `@@unique([storageKey])`, `@@index([patientId, createdAt(sort: Desc)])`, `@@index([authorId])`, and `@@index([recordId, createdAt])` from data-model.md. Use `@db.Uuid` with `@default(dbgenerated("gen_random_uuid()"))` and `onDelete: Cascade` on `patientId`, `authorId`, and `RadiologyImpressionRevision.recordId`. Add User back-relations `radiologyRecordsAsPatient`, `radiologyRecordsAsAuthor`, and `radiologyImpressionRevisionsAuthored`. `createdAt` is the API `recordedAt`. No upload table
- [X] T010 Add `DiagnosticDiagram`, `LineChartPoint`, and `ChartItem` to `prisma/schema.prisma`. Chart numbers are `Decimal(12, 4)`. Indexes and uniques match data-model.md, including `@@unique([diagramId, measuredAt])`, `@@unique([diagramId, label])`, and `@@unique([diagramId, sortOrder])`. Cascade deletes from the diagram to points and items, and from `User` to diagrams. Add User back-relations `diagnosticDiagramsAsPatient` and `diagnosticDiagramsAsAuthor`. `recordedAt` is the clinical instant; `createdAt` is insert time and is not the API `recordedAt`
- [X] T011 Generate the migration with `npm run db:migrate:dev -- --name init_radiology_diagrams`, producing `prisma/migrations/<timestamp>_init_radiology_diagrams/migration.sql`
- [X] T012 Hand-write the `RadiologyRecord` `CHECK` constraints into that `migration.sql` using quoted camelCase columns, matching the clinical-records migration style: `"fileSizeBytes" > 0`, `"mimeType" IN ('image/jpeg', 'image/png', 'application/pdf')`, `char_length(btrim("bodyPart")) BETWEEN 1 AND 100`, and `char_length("displayName") BETWEEN 1 AND 255`. Do not freeze the configurable 50 MB cap in a `CHECK`
- [X] T013 Hand-write the `DiagnosticDiagram` `CHECK` constraints into that same `migration.sql`: `"referenceLower" IS NULL = "referenceUpper" IS NULL`, `"referenceLower" IS NULL OR "referenceLower" <= "referenceUpper"`, and `"category" = 'LINE_CHART' OR ("referenceLower" IS NULL AND "referenceUpper" IS NULL)`
- [X] T014 Hand-write the `ChartItem` reference-band `CHECK` constraints into that same `migration.sql`: both ends null or both set, and `"referenceLower" <= "referenceUpper"` when both are set
- [X] T015 Apply the migration and regenerate the client with `npm run db:migrate` and `npx prisma generate`, then confirm `npm run typecheck` passes with the new model types
- [X] T016 Write integration spec `test/integration/radiology-constraints.integration.spec.ts` that bypasses the service and asserts PostgreSQL rejects a direct insert with `"fileSizeBytes" <= 0`, a MIME outside the three allowed values, a blank `"bodyPart"`, an empty `"displayName"`, a duplicate `"storageKey"`, a diagram with only one reference bound, an inverted band, a series band on a non-line chart, a `ChartItem` with an inverted or half-set band, two `LineChartPoint` rows sharing `(diagramId, measuredAt)`, and two `ChartItem` rows sharing a label or `sortOrder`

### Shared access predicate and audit names

- [X] T017 [P] Write failing unit spec `test/unit/radiology-access.spec.ts` for `listScope` and `canMutate` with no Nest imports: an admin, the patient, and a treating doctor resolve `'all'`; a doctor who is not treating resolves `'authored-only'`; every other subject resolves `'none'`; `canMutate` is true only for the author or an admin
- [X] T018 Implement `src/modules/radiology/radiology-access.ts` exporting `listScope(subject)` and `canMutate(subject, record)` until T017 passes. `subject` carries `role`, `userId`, and `isTreatingDoctor`. No Nest imports. Do not extract a shared patient-relationship service; callers load `isTreatingDoctor` themselves
- [X] T019 [P] Extend `ClinicalAuditResource` in `src/common/audit/clinical-audit.decorator.ts` with `'RADIOLOGY_RECORD'` and `'DIAGNOSTIC_DIAGRAM'`. Do not add an interceptor, a table, or a migration; `ClinicalAccessAudit.resource` is already `VarChar(64)`

### Test infrastructure

- [X] T020 [P] Extend `InfrastructureHandles`, `startInfrastructure`, and `stopInfrastructure` in `test/setup/containers.ts` to start `rustfs/rustfs:1.0.5` with Testcontainers `GenericContainer` (S3 port 9000, ready when `GET /health` succeeds) and expose the host endpoint. Start the container with a non-default key pair (not `rustfsadmin`) so the same container can serve `NODE_ENV=test` and the existing production boot. Do not mock the S3 API
- [X] T021 Point `bootAppAgainst` in `test/setup/nest-app.ts` at that container via `STORAGE_ENDPOINT`, `STORAGE_PUBLIC_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_REGION=us-east-1`, `STORAGE_FORCE_PATH_STYLE=true`, and the same non-default `STORAGE_ACCESS_KEY` / `STORAGE_SECRET_KEY`, set before `AppModule` is imported. Update the production and test boots in `test/e2e/startup-validation.e2e.spec.ts` to pass those same values. A production boot that still sends `rustfsadmin` must fail before Nest starts

**Checkpoint**: Schema is live, production credentials are refused, audit resource names exist, and every booted app can reach a real RustFS. User stories can now begin

---

## Phase 3: User Story 1 - Authorizing a direct file upload (Priority: P1) 🎯 MVP

**Goal**: A doctor, administrator, or in-scope receptionist receives a 15-minute permission to PUT one JPEG, PNG, or PDF straight into private storage, then confirms the stored object matches the authorized type. The cleaned display name is returned and not stored. The API never accepts the bytes.

**Independent Test**: Request an upload permission for an allowed file, PUT exactly those bytes, and confirm the system reports a match — with no radiology record or diagram capability exercised.

### Tests for User Story 1 (write first, confirm they fail)

- [X] T022 [P] [US1] Write failing unit spec `test/unit/storage-key.spec.ts` for `buildStorageKey`, `parseStorageKey`, and `extensionForMime` in `src/modules/storage/storage-key.ts`. Keys are `{category}/{patientId}/{fileId}.{ext}` with lowercase UUIDs, category `radiology` or `lab_test`, and extension `jpg`, `png`, or `pdf` taken from the MIME (`image/jpeg`, `image/png`, `application/pdf`) and never from the display name. Two builds produce two file ids. A malformed key is an invalid discriminated result, not `any`
- [X] T023 [P] [US1] Write failing unit spec `test/unit/display-name.spec.ts` for `cleanDisplayName` in `src/modules/storage/display-name.ts` and `contentDisposition` in `src/modules/storage/content-disposition.ts`. Cleaning strips folder separators and control characters, rejects a name that is empty after cleaning or longer than 255 characters, and does not invent a name. The header carries an ASCII `filename` fallback and an RFC 5987 UTF-8 `filename*` so an Arabic label survives
- [X] T024 [P] [US1] Write failing integration spec `test/integration/storage-presign.integration.spec.ts` against real RustFS. Cover: a doctor `POST /api/v1/storage/upload-permissions` for a JPEG under the size limit returns `201` with a new `storageKey`, `method: PUT`, `uploadUrl`, `Content-Type` and `Content-Length` headers, the cleaned `displayName`, and an absolute `expiresAt` about 15 minutes out; PUT of those exact bytes then `POST /api/v1/storage/files/confirm` returns `200` with `category`, `patientId`, `mimeType`, and `sizeBytes`; a receptionist with a non-cancelled appointment at one of their clinics can permission a lab-test PDF, and a receptionist without that appointment is `404` `storage.object_not_found`; a patient is `403` `auth.forbidden`; a missing or non-patient id, a disallowed MIME, and a size of 0, negative, or above `storage.maxFileSizeBytes` issue no permission; a PUT with the wrong `Content-Type` or size is rejected by RustFS and confirm is not `200` (`404` `storage.object_not_found` when the object is absent, `409` `storage.upload_mismatch` when an object exists with a different type); an out-of-scope confirmer is `404` and the handler does not call RustFS; two permissions with the same display name return two keys; a permission issued with `STORAGE_PRESIGN_EXPIRY_SECONDS=1` cannot be confirmed after expiry and the next permission uses a new key; a lab-test key confirms. Assert no PostgreSQL row stores the display name

### Implementation for User Story 1

- [X] T025 [P] [US1] Implement `src/modules/storage/storage-key.ts` exporting `buildStorageKey`, `parseStorageKey`, and `extensionForMime` until T022 passes. No Nest imports. `parseStorageKey` returns a discriminated union
- [X] T026 [P] [US1] Implement `src/modules/storage/display-name.ts` (`cleanDisplayName`) and `src/modules/storage/content-disposition.ts` (`contentDisposition`) until T023 passes. No Nest imports
- [X] T027 [P] [US1] Create `src/modules/storage/errors.ts` with a `StorageDomainError` base and concrete errors for `storage.invalid_mime_type` (400), `storage.file_too_large` (400), `storage.display_name_invalid` (400), `storage.invalid_key` (400), `storage.object_not_found` (404 `NOT_FOUND`), `storage.upload_mismatch` (409 `CONFLICT`), and `storage.unavailable` (503 `SERVICE_UNAVAILABLE`), each with `i18nKey`, `httpStatus`, and `errorCategory`, following `src/modules/prescriptions/errors.ts`
- [X] T028 [P] [US1] Add the `errors.storage.*` keys from [contracts/i18n-keys.md](./contracts/i18n-keys.md) to `src/i18n/en/errors.json` and `src/i18n/ar/errors.json` in the same change
- [X] T029 [P] [US1] Create `src/modules/storage/object-storage.ts` defining the `ObjectStorage` interface: `presignPut({ key, mimeType, sizeBytes, expiresInSeconds })`, `presignGet({ key, mimeType, downloadFileName, expiresInSeconds })`, `head(key)` returning `{ mimeType, sizeBytes }` or absent, and `ensureBucket({ name, corsOrigins })`. Callers outside this module must not see raw AWS SDK types
- [X] T030 [US1] Implement `src/modules/storage/rustfs-object-storage.ts` with two `S3Client`s: one bound to `storage.endpoint` for `HeadBucket`, `CreateBucket`, `PutBucketCors`, and `HeadObject`; one bound to `storage.publicEndpoint` used only to presign. Use path-style addressing, region `us-east-1`, and `requestChecksumCalculation` / `responseChecksumValidation` of `WHEN_REQUIRED`. Sign `PutObject` with `ContentType` and `ContentLength` only. Sign `GetObject` with `ResponseContentType` and `ResponseContentDisposition`. `PutBucketCors` allows `PUT`, `GET`, and `HEAD` for `storage.corsOrigins` and exposes `ETag`. `onModuleInit` runs `ensureBucket`; a failure must stop process startup. Map transport failures to `storage.unavailable`
- [X] T031 [P] [US1] Create `src/modules/storage/dto/create-upload-permission.dto.ts` and `src/modules/storage/dto/confirm-file.dto.ts` for the global `I18nValidationPipe` (`whitelist: true`). Category is `RADIOLOGY` or `LAB_TEST`. MIME is `image/jpeg`, `image/png`, or `application/pdf` with message `storage.invalid_mime_type`. `sizeBytes` is an integer of at least 1 with message `storage.file_too_large`. `displayName` and `storageKey` are required strings. The configurable maximum is enforced in the service, not as a hardcoded `@Max`
- [X] T032 [US1] Implement `src/modules/storage/storage.service.ts` with `createUploadPermission`, `confirm`, and `createDownloadUrl` per [contracts/internal-services.md](./contracts/internal-services.md). Permission cleans the display name, echoes it, stores nothing, builds a new key, and presigns a PUT. `confirm` parses the key, checks scope before `HeadObject`, returns `storage.object_not_found` when the object is absent, and `storage.upload_mismatch` when the stored `Content-Type` does not match the key's MIME. A doctor or administrator may act for any existing patient. A receptionist may act only when that patient has an `Appointment` with `status` not `CANCELLED` at a clinic in their `ReceptionistClinicAssignment`. Duplicate that appointment query here; do not refactor prescriptions. A missing user or a user whose role is not `PATIENT` is `storage.object_not_found`. `createDownloadUrl(record)` presigns a GET from the record's key, MIME, and cleaned display name and takes no auth argument. These methods are not clinical reads and must not write `ClinicalAccessAudit`. No method accepts file bytes
- [X] T033 [US1] Implement `src/modules/storage/storage.controller.ts` with `POST /storage/upload-permissions` (`201`) and `POST /storage/files/confirm` (`200`) per [contracts/storage-http-api.md](./contracts/storage-http-api.md), guarded by `@Roles('DOCTOR', 'ADMIN', 'RECEPTIONIST')`. Do not add `@AuditsClinicalAccess`. Do not add a list or download route
- [X] T034 [US1] Create `src/modules/storage/storage.module.ts` providing `RustfsObjectStorage` as `ObjectStorage`, export `StorageService`, and register `StorageModule` in `src/app.module.ts`. Do not mark the module `@Global()`

**Checkpoint**: Staff can land a file in private storage and confirm it. No radiology row exists yet. Independently demonstrable

---

## Phase 4: User Story 2 - Attaching a verified radiology scan (Priority: P1)

**Goal**: A doctor or administrator attaches one confirmed radiology object to the patient as an available scan, then replaces the impression (keeping history) or archives and restores it. Patients and receptionists cannot do any of this.

**Independent Test**: Upload a radiology file for a patient, attach it with scan type and body part, and read the stored record back from the attach response — without the patient-facing list or diagrams.

### Tests for User Story 2 (write first, confirm they fail)

- [X] T035 [P] [US2] Write failing integration spec `test/integration/radiology-records.integration.spec.ts`. Arrange objects with the US1 permission route, or with a direct `PutObject` of a grammar-valid key if only `StorageService` is under test. Cover: attach returns `201` `AVAILABLE` with scan type, body part, cleaned display name, MIME, size, author, patient, and `recordedAt`, and the body has no `download`; a blank impression is stored null; a lab-test key or a key for another patient is `409` `radiology.wrong_file` and writes no row; a missing object is `404` `storage.object_not_found` and writes no row; a patient who is not a patient is `404` `radiology.not_found`; MIME or size differing from the body is `409` `storage.upload_mismatch` and writes no row; a second attach and two concurrent attaches via `Promise.all` leave exactly one row and the loser is `409` `radiology.already_attached`; a missing scan type or body part, or a scan type outside the enum, is `400` and writes nothing; a patient or receptionist attach is `403` and the row is unchanged; the author or an admin replacing the impression inserts the previous value, including null and a clear to empty, into `RadiologyImpressionRevision` in the same transaction; a treating doctor who did not author the row is `403`; a doctor with no relationship is `404`; archive and restore flip `ARCHIVED` / `AVAILABLE`; setting the current status returns `200` and writes nothing else; archive does not delete the object; RustFS unreachable during attach is `503` `storage.unavailable` and writes no row

### Implementation for User Story 2

- [X] T036 [P] [US2] Create `src/modules/radiology/errors.ts` with `RadiologyNotFoundError` (`radiology.not_found`, 404), `RadiologyWrongFileError` (`radiology.wrong_file`, 409), and `RadiologyAlreadyAttachedError` (`radiology.already_attached`, 409), following `src/modules/prescriptions/errors.ts`. Reuse `storage.upload_mismatch`, `storage.object_not_found`, and `storage.unavailable` from `src/modules/storage/errors.ts` rather than duplicating them
- [X] T037 [P] [US2] Add `errors.radiology.not_found`, `errors.radiology.wrong_file`, and `errors.radiology.already_attached` to `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`
- [X] T038 [P] [US2] Create `src/modules/radiology/dto/create-radiology-record.dto.ts`, `src/modules/radiology/dto/replace-impression.dto.ts`, and `src/modules/radiology/dto/set-radiology-status.dto.ts`. Scan type is the Prisma enum. `bodyPart` is trimmed text of 1–100 characters. `impression` is optional on create, at most 4,000 characters, and blank becomes null. Replace requires `impression` and allows `""`. Status is `ARCHIVED` or `AVAILABLE`. Add a `validation.radiology.*` message key for each constraint to `src/i18n/en/validation.json` and `src/i18n/ar/validation.json` in the same change. No English or Arabic literal in the DTO
- [X] T039 [US2] Implement `attach` on `src/modules/radiology/radiology.service.ts`. Parse the key with `parseStorageKey` and require category `radiology` and the same `patientId` before calling storage. Call `StorageService` for the head (do not import `@aws-sdk/*`). Require the stored MIME and size to equal the body. Insert one `AVAILABLE` row inside `prisma.runInTransaction` with the cleaned display name supplied on this request. Map Prisma `P2002` on `storageKey` to `radiology.already_attached`. The first insert writes no impression revision. The `201` view omits `storageKey` and any download link. `recordedAt` is `createdAt` as an ISO-8601 instant with a `Z` offset. Do not audit this write
- [X] T040 [US2] Implement `replaceImpression` and `setStatus` on `src/modules/radiology/radiology.service.ts`. Load whether the caller is a treating doctor with the same non-cancelled `Appointment` predicate `MedicalHistoryService` uses, then call `canMutate` and `listScope` from `src/modules/radiology/radiology-access.ts`. Author or admin may replace. The transaction inserts a `RadiologyImpressionRevision` of the previous impression, including null, then updates the column. Clearing stores null. A treating non-author is `403` `auth.forbidden`. A doctor with no visible row is `404` `radiology.not_found`. `setStatus` only flips `AVAILABLE` / `ARCHIVED`. The same status returns `200` without a further write. Neither method deletes the object or the row, and neither is audited
- [X] T041 [US2] Implement the mutating routes on `src/modules/radiology/radiology.controller.ts`: `POST /radiology-records`, `PATCH /radiology-records/:recordId/impression`, and `PATCH /radiology-records/:recordId/status` per [contracts/radiology-http-api.md](./contracts/radiology-http-api.md). `@Roles('DOCTOR', 'ADMIN')` on each. Do not add `@AuditsClinicalAccess` to these writes. No `DELETE` route
- [X] T042 [US2] Create `src/modules/radiology/radiology.module.ts` importing `StorageModule` (explicit import, not `@Global()`), register the controller and service, and add `RadiologyModule` to `src/app.module.ts`

**Checkpoint**: A confirmed radiology file becomes one clinical record with impression history and archive. Independently demonstrable

---

## Phase 5: User Story 3 - Reading radiology without leaking it (Priority: P1)

**Goal**: A patient, a treating doctor, an authoring doctor, and an administrator read the radiology list with a fresh 15-minute download link. Everyone else is refused without learning whether rows exist. Links are never stored.

**Independent Test**: Seed scans for two patients and confirm each patient downloads only their own, a treating doctor sees the patient's scans, an authoring doctor who never treated the patient sees only the scans they recorded, and every other requester is refused.

### Tests for User Story 3 (write first, confirm they fail)

- [X] T043 [P] [US3] Write failing integration spec `test/integration/radiology-access.integration.spec.ts` covering the FR-018 matrix: the patient sees only their rows and a second patient is `404` `radiology.not_found`; a treating doctor sees every row, including other authors; a non-treating author sees only their rows; a doctor with neither relationship is `404`; an administrator sees the full list; a receptionist is `403` `auth.forbidden`; a patient with no rows who may list gets `200` with `items: []` and `total: 0`; ordering is newest `recordedAt` first; default page size is 20, `pageSize=101` is `400` `validation.pagination.page_size_max`, and `total` is the full count; archived rows are included and still download; `GET` of `download.url` within expiry returns the original bytes and a `Content-Disposition` carrying the record's cleaned display name; a second list issues a new URL while the previous URL still works until its own expiry; the `RadiologyRecord` row contains neither URL; if RustFS cannot sign, the list is `503` `storage.unavailable` and not a partial page
- [X] T044 [P] [US3] Write failing integration spec `test/integration/radiology-audit.integration.spec.ts` for radiology reads only (SC-012): exactly one `GRANTED` `RADIOLOGY_RECORD` entry for a treating-doctor or administrator list, exactly one `REFUSED` entry for a cross-patient or unrelated-doctor attempt, and zero entries for a patient reading their own list. A page is one entry, not one per row. Upload, confirm, attach, impression replace, and archive write none

### Implementation for User Story 3

- [X] T045 [P] [US3] Create `src/modules/radiology/dto/list-radiology-records.query-dto.ts` extending `PaginationQueryDto` from `src/common/dto/pagination.query-dto.ts`
- [X] T046 [US3] Implement `list` on `src/modules/radiology/radiology.service.ts`. Call `ClinicalAuditContext.setSubjectPatient(patientId)` before the scope decision, including on the refusal path. Load `isTreatingDoctor` with the non-cancelled appointment predicate, then `listScope`. `'all'` returns every row; `'authored-only'` filters `authorId` and answers `404` `radiology.not_found` when that set is empty; `'none'` is `404`. Order by `createdAt` descending, page with `toSkipTake` and `buildPage` from `src/common/pagination.ts`, and attach a new `StorageService.createDownloadUrl` per row. Signing failure fails the whole request with `storage.unavailable`. The view matches [contracts/radiology-http-api.md](./contracts/radiology-http-api.md) and does not persist the URL
- [X] T047 [US3] Add a list controller in `src/modules/radiology/radiology.controller.ts` with `@Controller('patients')` and `@Get(':patientId/radiology-records')`, following `MedicalHistoryController`. `@Roles('PATIENT', 'DOCTOR', 'ADMIN')` and `@AuditsClinicalAccess('RADIOLOGY_RECORD')`. Register it from `src/modules/radiology/radiology.module.ts`

**Checkpoint**: Confidentiality and download links are closed. A patient can open their own scan. Independently demonstrable against seeded rows

---

## Phase 6: User Story 4 - Recording a diagnostic chart (Priority: P2)

**Goal**: A doctor or administrator records an immutable line, bar, or radar chart. The patient, treating doctors, and administrators read them back, filtered by kind. Invalid charts store nothing.

**Independent Test**: Save one valid chart of each kind for a patient and read them back filtered by kind, while invalid charts are rejected and leave nothing stored.

### Tests for User Story 4 (write first, confirm they fail)

- [X] T048 [P] [US4] Write failing unit spec `test/unit/diagram-rules.spec.ts` for `src/modules/diagnostic-diagrams/diagram-rules.ts`. Reject a future `recordedAt`, a line point later than `recordedAt`, a duplicate instant, a duplicate label, an empty line or bar series, a radar chart with fewer than three axes, an inverted reference band, a unit longer than 40 characters, and more than 500 points. Allow a point at the same instant as `recordedAt` and a missing band. A blank unit normalizes to null. A bare datetime with no `Z` or numeric offset is invalid. No Nest imports
- [X] T049 [P] [US4] Write failing integration spec `test/integration/diagnostic-diagrams.integration.spec.ts`. Cover one valid chart of each kind; line points submitted newest-first come back oldest-first; bar and radar items stay in submission order; `unit` is omitted when blank and `referenceBand` is omitted when absent; values are JSON numbers; a root `referenceBand` on a bar or radar chart is `400` `diagrams.band_not_allowed`; each invalid body in T048 is `400` and a direct count of `DiagnosticDiagram` rows is unchanged; a patient or receptionist create is `403` and stores nothing; a non-patient id is `404` `diagrams.not_found`; the patient reads their own charts, a treating doctor reads all, a non-treating author reads only theirs, an author of none is `404`, an administrator reads all, a receptionist list is `403`, and another patient is `404`; `category` filters to one kind and omitting it returns every kind, newest `recordedAt` first; an empty list is `200` with `total: 0`; `pageSize=101` is `400`; `PATCH` and `DELETE` are `404` and do not change the row

### Implementation for User Story 4

- [X] T050 [P] [US4] Implement `src/modules/diagnostic-diagrams/diagram-rules.ts` exporting `assertDiagram(input, now)` and `normalizeUnit` until T048 passes. `MAX_CHART_POINTS` is the constant `500`. No Nest imports and no Luxon import. Compare offset instants to the `now` argument
- [X] T051 [P] [US4] Create `src/modules/diagnostic-diagrams/errors.ts` with `DiagramNotFoundError` (`diagrams.not_found`, 404), `DiagramInvalidDatasetError` (`diagrams.invalid_dataset`, 400 `VALIDATION_ERROR`), and `DiagramBandNotAllowedError` (`diagrams.band_not_allowed`, 400 `VALIDATION_ERROR`)
- [X] T052 [P] [US4] Add `errors.diagrams.not_found`, `errors.diagrams.invalid_dataset`, and `errors.diagrams.band_not_allowed` to `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`
- [X] T053 [US4] Create `src/modules/diagnostic-diagrams/dto/create-diagnostic-diagram.dto.ts`, a class-validator constraint in `src/modules/diagnostic-diagrams/dto/assert-diagram.constraint.ts` that delegates to `assertDiagram` so the failure still leaves the pipe as `400`, and `src/modules/diagnostic-diagrams/dto/list-diagnostic-diagrams.query-dto.ts` extending `PaginationQueryDto` with an optional `category` of `LINE_CHART`, `BAR_CHART`, or `RADAR_CHART`. `testName` is required and at most 120 characters. Item labels are 1–80 characters. `recordedAt` and each `measuredAt` must include `Z` or a numeric offset. Add each `validation.diagrams.*` key to both `src/i18n/en/validation.json` and `src/i18n/ar/validation.json` in the same change
- [X] T054 [US4] Implement `create` and `list` on `src/modules/diagnostic-diagrams/diagnostic-diagrams.service.ts`. `create(input, now, auth)` re-checks `assertDiagram` and inserts the header plus `LineChartPoint` or `ChartItem` rows in one `prisma.runInTransaction`. Line charts get points only; bar and radar charts get items only, with `sortOrder` the zero-based submission index. A rule failure inserts nothing. There is no update or delete method. `list` uses `listScope` from `src/modules/radiology/radiology-access.ts` (import the pure file; do not import `StorageModule`) and the same treating-doctor query as radiology. Call `ClinicalAuditContext.setSubjectPatient` before returning or throwing. Order charts by `recordedAt` descending, line points by `measuredAt` ascending, and items by `sortOrder` ascending. Map `Decimal` values to JSON numbers. `recordedAt` in the response is the clinical column, not `createdAt`
- [X] T055 [US4] Implement `src/modules/diagnostic-diagrams/diagnostic-diagrams.controller.ts` with `POST /diagnostic-diagrams` (`@Roles('DOCTOR', 'ADMIN')`, no audit decorator, pass `new Date()` as `now`) and `GET /patients/:patientId/diagnostic-diagrams` (`@Controller('patients')`, `@Roles('PATIENT', 'DOCTOR', 'ADMIN')`, `@AuditsClinicalAccess('DIAGNOSTIC_DIAGRAM')`) per [contracts/diagnostic-diagrams-http-api.md](./contracts/diagnostic-diagrams-http-api.md). Do not declare `PATCH` or `DELETE`
- [X] T056 [US4] Create `src/modules/diagnostic-diagrams/diagnostic-diagrams.module.ts` and register it in `src/app.module.ts`. The module must not import `StorageModule`
- [X] T057 [US4] Extend `test/integration/radiology-audit.integration.spec.ts` with diagram reads: exactly one `GRANTED` or `REFUSED` `DIAGNOSTIC_DIAGRAM` entry for each staff read and each refusal, and zero entries for a patient reading their own charts. Create is not audited

**Checkpoint**: Charts of all three kinds can be recorded and read under the same confidentiality rules as radiology. Independently demonstrable

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Gates that apply once the stories above are in place

- [X] T058 [P] Run `npm test` and confirm `test/unit/i18n-parity.spec.ts` passes, then read the new Arabic strings in `src/i18n/ar/errors.json` and `src/i18n/ar/validation.json` for consistency with the existing clinical catalogs
- [X] T059 [P] Confirm `src/modules/radiology` and `src/modules/diagnostic-diagrams` do not import `@aws-sdk/*` or `luxon`, `src/modules/diagnostic-diagrams` does not import `StorageModule`, and no application method updates a diagram or deletes a record, revision, point, item, or object
- [X] T060 Add an integration assertion that a radiology page and a diagram page each return in under 3 seconds (SC-007, SC-008) and that `EXPLAIN` uses the `(patientId, createdAt DESC)` and `(patientId, category, recordedAt DESC)` indexes. Confirm a permission plus confirm of a file at or under 10 MB finishes in under 1 minute (SC-001)
- [X] T061 Run the full gate from [quickstart.md](./quickstart.md): `npm run typecheck`, `npm run lint`, `npm test`, and `npm run test:integration`, all green
- [X] T062 Walk the manual path in [quickstart.md](./quickstart.md): permission, PUT, confirm, attach, patient list and download, cross-patient `404`, and a line chart whose points come back oldest first

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: No dependencies — start immediately
- **Foundational (Phase 2)**: Depends on Setup — **blocks all user stories**
- **User Stories (Phases 3–6)**: All depend on Foundational
- **Polish (Phase 7)**: Depends on the stories being delivered

### User story dependencies

- **US1 (P1)**: Depends only on Foundational. No radiology row and no diagram. This is the MVP
- **US2 (P1)**: Depends on Foundational and on US1's `StorageService` head/confirm and key parser. The attach suite can place an object with `PutObject` instead of the permission route. It does not depend on US3 or US4
- **US3 (P1)**: Depends on Foundational, on US1's `createDownloadUrl`, and on radiology rows. Seed rows directly to test the access matrix without exercising attach. List code edits `radiology.service.ts` and `radiology.controller.ts` after US2
- **US4 (P2)**: Depends on Foundational, including `radiology-access.ts` and the diagram tables. It does not import `StorageModule` and can proceed in parallel with US1. T057 edits the audit spec started in US3, so run T057 after T044

### Within each story

- Tests are written first and must fail before implementation begins (Constitution IV)
- Pure modules before services, services before controllers, controllers before module registration
- Database constraints are verified by direct SQL, not only through the service
- A story's checkpoint is reachable without the later stories

### Sequencing constraints worth noting

- T008 through T015 edit `prisma/schema.prisma` or the generated `migration.sql` and are strictly sequential
- T012 through T014 edit the same `migration.sql`, so they cannot be parallelized
- T006 must land before T021, because boot reads the new env keys
- T020 must land before T021
- T030 and T032 are the only production files that import the AWS SDK
- T039 and T040 edit `radiology.service.ts` before T046 adds `list` to that same file
- T057 extends `test/integration/radiology-audit.integration.spec.ts` after T044 creates it
- T028, T037, and T052 all edit `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`. T034, T042, and T056 all edit `src/app.module.ts`. When US1 and US4 run together, land those shared files one story at a time

---

## Parallel Execution Examples

**Foundational work that does not share a file** (after T001):

```bash
Task: "Write failing unit spec test/unit/storage-env.spec.ts"
Task: "Write failing unit spec test/unit/radiology-access.spec.ts"
Task: "Extend ClinicalAuditResource in src/common/audit/clinical-audit.decorator.ts"
Task: "Start rustfs/rustfs:1.0.5 from test/setup/containers.ts"
```

**User Story 1 tests** (different files, write together, all should fail):

```bash
Task: "Write failing unit spec test/unit/storage-key.spec.ts"
Task: "Write failing unit spec test/unit/display-name.spec.ts"
Task: "Write failing integration spec test/integration/storage-presign.integration.spec.ts"
```

**User Story 1 pure modules** (after those tests fail):

```bash
Task: "Implement src/modules/storage/storage-key.ts"
Task: "Implement src/modules/storage/display-name.ts and content-disposition.ts"
Task: "Create src/modules/storage/errors.ts"
Task: "Add errors.storage keys to both locale catalogs"
Task: "Create src/modules/storage/object-storage.ts"
```

**After Foundational, US1 and US4 can proceed together** (US4 does not use the object store):

```bash
Task: "User Story 1 storage permission and confirm"
Task: "User Story 4 diagram rules, create, and list"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational (blocks every story)
3. Complete Phase 3: User Story 1
4. **STOP and VALIDATE**: Permission, PUT, and confirm against real RustFS, including the receptionist scope and a rejected type or size
5. Demo the direct-to-bucket upload before any clinical record exists

### Incremental Delivery

1. Setup + Foundational → schema, credentials gate, and RustFS test container ready
2. US1 → files can be stored and confirmed → **MVP**
3. US2 → a confirmed radiology object becomes one record, with impression history and archive
4. US3 → authorized readers get a fresh download link; everyone else learns nothing → **first release that belongs in a patient chart**
5. US4 → line, bar, and radar charts under the same read rules
6. Polish → i18n parity, index checks, and the quickstart path

US1 alone is demonstrable. Do not put real patient images in an environment that has US1 without US2 and US3: an unattached object cannot be opened through this feature, and a list without the access matrix is the failure the spec forbids.

### Parallel Team Strategy

After Foundational:

- Developer A: User Story 1, then User Story 2, then User Story 3 (they share `StorageService` and then `radiology.service.ts`)
- Developer B: User Story 4 as soon as Foundational finishes, joining the audit spec only at T057

---

## Notes

- 62 tasks total: 4 setup, 17 foundational, 13 for US1, 8 for US2, 5 for US3, 10 for US4, 5 polish
- 30 tasks are marked `[P]` as safely parallelizable
- Every task names an exact file path
- Verify each test fails before implementing against it — a test that passes immediately is testing nothing
- Commit after each task or logical group
- Do not add Redis, a Luxon call, an upload table, a `jsonb` payload, a download-URL column, or a `DeleteObject` path
