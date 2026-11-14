# Phase 0 Research: Radiology Files & Diagnostic Diagrams

**Feature**: `007-radiology-diagnostic-diagrams` | **Date**: 2026-11-14 | **Spec**: [spec.md](./spec.md)

This document resolves every technical unknown in the Technical Context of [plan.md](./plan.md). Each decision records what was chosen, why, and what was rejected.

---

## Decision 1 — Private files live in pinned RustFS, reached only through the S3 API

**Decision**: Add `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` as runtime dependencies. Dev and Testcontainers run `rustfs/rustfs:1.0.5` (digest-pinned in compose comments by tag, never `latest` or a `*-preview*` tag). The API talks to it with path-style addressing, region `us-east-1`, and `requestChecksumCalculation` / `responseChecksumValidation` set to `WHEN_REQUIRED`. Two `S3Client` instances: one bound to `STORAGE_ENDPOINT` for `HeadBucket`, `CreateBucket`, `PutBucketCors`, and `HeadObject`; one bound to `STORAGE_PUBLIC_ENDPOINT` (defaulting to `STORAGE_ENDPOINT`) used only to presign. Credentials `rustfsadmin` / `rustfsadmin` are legal in development and test and are rejected by the Zod env schema when `NODE_ENV=production`.

**Rationale**: The spec forbids the API from accepting file bytes (FR-008). RustFS is the roadmap's S3-compatible store (PLAN.md SPEC-040); MinIO is explicitly excluded. Tag `1.0.5` is the current stable GA patch on Docker Hub as of this plan (1.0.0 GA shipped 2026-09-16). Path-style is RustFS's default; virtual-hosted URLs need `RUSTFS_SERVER_DOMAINS` and are unnecessary locally. Recent AWS SDK versions add default checksum query parameters that S3-compatible servers reject, so checksum calculation stays `WHEN_REQUIRED`. Presigned URLs must be signed with the host the browser will call, which is why the public endpoint is separate from the in-network endpoint (`http://rustfs:9000` versus `http://localhost:9000`). Official RustFS env names are `RUSTFS_ACCESS_KEY`, `RUSTFS_SECRET_KEY`, `RUSTFS_ADDRESS`, `RUSTFS_CONSOLE_ADDRESS`, and `RUSTFS_VOLUMES`. A named volume avoids the non-root container's bind-mount permission trap. Health is `GET /health` on port 9000. ACLs are unsupported, so the bucket stays private by never attaching a public policy; access is presigned URLs only.

**Alternatives considered**:

- **MinIO or AWS S3.** Rejected by PLAN.md. The SDK stays provider-agnostic so only env vars change if the endpoint later moves.
- **`latest` or a preview tag.** Rejected. RustFS publishes frequent previews; a floating tag makes the Testcontainers round trip non-reproducible.
- **Streaming the file through Nest.** Rejected by FR-008.
- **One S3 client for both server calls and presigning.** Rejected because a signature over the Docker service hostname is unusable from a browser on the host.

---

## Decision 2 — The storage key is the file's only identity; the display name is not stored until attach

**Decision**: Do not add an upload-intent table. `createUploadPermission` validates the caller, patient, category, MIME, size, and display name, then returns a presigned `PUT` plus a new key. The cleaned display name is echoed in that response and discarded. It is persisted only as `RadiologyRecord.displayName` when a radiology record is attached. Confirmation is `HeadObject` compared to the authorized MIME and byte size. Lab-test keys can be confirmed and cannot be attached.

**Rationale**: Clarification on 2026-11-14: the name is saved only on the radiology record, and lab-test uploads keep no name. A permission row would invent a stored label the spec forbids. The key itself carries the authorization facts the server must re-check: `radiology|lab_test/{patientId}/{uuidv4}.{ext}`, with the extension taken from the MIME (`image/jpeg` → `jpg`, `image/png` → `png`, `application/pdf` → `pdf`) and never from the display name. Category is the enum value lowercased, so `LAB_TEST` becomes `lab_test`.

**Alternatives considered**:

- **A `StoredFile` row written at permission time.** Rejected. It would store the display name early, contradicting the clarification, and would drift from RustFS whenever an upload never arrives.
- **Putting the original filename in the key.** Rejected by FR-003 and FR-005.

---

## Decision 3 — Upload and download permissions are presigned PUT and GET with the declared type, size, and filename bound in

**Decision**: `PutObject` is signed with `ContentType` and `ContentLength`. The response tells the client to send those two headers and no others that would change the signature. Expiry comes from `STORAGE_PRESIGN_EXPIRY_SECONDS` (default 900) and is returned as an absolute `expiresAt`. `GetObject` is signed with `ResponseContentType` set to the record's MIME and `ResponseContentDisposition` set from the cleaned display name, using RFC 5987 `filename*` (UTF-8) plus an ASCII fallback, so Arabic labels survive download. Download links are computed per read and never written to PostgreSQL.

**Rationale**: FR-004 requires a different type or size to be rejected by storage itself, which only holds if those headers are part of the signature. FR-020 requires the downloaded file to carry the display name. Display names are free text in either language, so a bare quoted `filename` is not enough.

**Alternatives considered**:

- **Signing only `ContentType`.** Rejected. A client could then upload a different size under a valid type.
- **A server-side download proxy that sets the filename.** Rejected. It would pull file bytes through the API, which FR-008 and FR-009 forbid.
- **Persisting the presigned URL.** Rejected by FR-020.

---

## Decision 4 — Chart payloads are relational rows, not a JSON blob, and they are not GIN-indexed

**Decision**: `DiagnosticDiagram` is a header (patient, author, test name, chart kind, optional unit, recorded instant, and for line charts one optional reference band). Line points are `LineChartPoint` rows with `@@unique([diagramId, measuredAt])`. Bar and radar entries are `ChartItem` rows with `@@unique([diagramId, label])`, a `sortOrder`, an optional per-item reference band, and a `kind` check that the parent category is `BAR_CHART` or `RADAR_CHART`. Values are `Decimal(12, 4)`. Line points are returned ordered by `measuredAt` ascending. Bar and radar items are returned by `sortOrder` ascending, which is the submission order. No GIN index is created.

**Rationale**: The clarification session closed the three shapes the way Phase 3's clarification closed the vitals set. Constitution II requires uniqueness to be enforced by the database. Duplicate instants and duplicate labels are uniqueness rules; a `jsonb` document cannot carry a unique constraint on its elements, and an immutable insert does not remove the obligation when PostgreSQL can express it. `Decimal` rejects `NaN` and `Infinity`, which FR-025 requires to be finite. PLAN.md's GIN index would serve queries inside the JSON document. The spec's only filter is chart kind plus patient plus recorded time (FR-030), which a btree on `(patientId, category, recordedAt DESC)` answers. Phase 3's research note that "jsonb remains right for Phase 4" assumed the payload was still open-ended. It is not.

Minimum counts (one line point, one bar, three radar axes) and the 500-point cap stay in the boundary validator. A `CHECK` cannot see child-row counts without a trigger, and Phase 3 already rejected triggers as invisible to Prisma and to the test suite. Those limits are single-request invariants on an immutable insert, not concurrent uniqueness.

**Alternatives considered**:

- **`dataset Json` plus a Zod or class-validator parse, as PLAN.md SPEC-042 sketched.** Rejected for the same reason typed vitals replaced `vitalsJson`: the shape is closed, and the database would not enforce unique instants or unique labels.
- **Three unrelated item tables.** Rejected. Bar and radar items are the same shape; a `kind` column on the parent plus one `ChartItem` table avoids a third model. Line points differ because their identity is a timestamp and their band sits on the series, so they stay separate.
- **A GIN index kept for roadmap fidelity.** Rejected. Nothing in the spec queries inside the payload, and an unused GIN still costs writes.

---

## Decision 5 — Diagram times are absolute instants; the diagram is not tied to a clinic

**Decision**: `recordedAt` and each line-chart `measuredAt` are `timestamptz`. The API accepts only ISO-8601 strings that include a numeric offset or `Z`. A bare local datetime is a validation error. Responses return the same instants as ISO-8601 with a `Z` offset. "Not in the future" and "point at or before recordedAt" compare those instants to a `now` argument. No `clinicId` is stored on the diagram.

**Rationale**: Diagrams are patient-level and are not tied to an appointment (spec Assumptions). A patient can be seen at clinics with different IANA zones, so picking "the" clinic timezone would be an invention. An offset instant is already unambiguous, which is what FR-033 requires to be returned. Radiology `recordedAt` is the server instant of attachment, stored the same way. Clinic-local wall clocks remain the job of `src/common/time/clinic-time.ts` for appointments and visits; this feature does not import Luxon outside that module.

**Alternatives considered**:

- **Require `clinicId` and interpret naive datetimes in that clinic's zone.** Rejected. It binds a patient-level chart to a place the spec does not mention, and two clinics would make the same numbers depend on which id the caller sent.
- **A single practice timezone env var.** Rejected. Clinics already have their own `timezone`, and a second source of truth would drift.

---

## Decision 6 — Authorization and audit reuse Phase 3, with 404 non-disclosure

**Decision**: Extend `ClinicalAuditResource` with `'RADIOLOGY_RECORD'` and `'DIAGNOSTIC_DIAGRAM'`. List and would-be read handlers use the existing `@AuditsClinicalAccess` interceptor. `ClinicalAccessAudit.resource` is already `VarChar(64)`, so no migration is required. Patient self-reads stay unaudited because the interceptor already skips them when the subject patient equals the caller. Upload permission and confirmation are not clinical reads and are not audited. Impression replacement and archive are writes and are not audited.

List scope is a pure function: admin, the patient, and a treating doctor receive every row; a doctor who is not treating receives only rows they authored, and the service answers 404 when that set is empty; another patient is 404. A receptionist is rejected by `RolesGuard` with 403 before the query, which does not reveal whether rows exist. "Treating" stays "at least one appointment with `status != CANCELLED`", the same predicate `PrescriptionsService` uses. This feature duplicates that query rather than refactoring prescriptions. Receptionist upload and confirm require a non-cancelled appointment at one of their assigned clinics. Wrong role (patient uploading, receptionist attaching) is `403` from `RolesGuard`. A staff member who fails the patient-scope check on confirm or on a read gets `404` with the same not-found key as a missing object, and confirm checks that scope before `HeadObject`.

**Rationale**: SC-006 and SC-012 match the confidentiality and audit guarantees Phase 3 already implements. A new audit pipeline would risk a second entry per request. Returning 403 for an out-of-scope patient tells the caller the row exists.

**Alternatives considered**:

- **403 for every refusal.** Rejected. It discloses existence, which FR-019 and FR-029 forbid.
- **Extracting a shared `PatientRelationshipService` in this feature.** Rejected as drive-by refactoring. The predicate is eight lines and already specified; a later cleanup can unify it.

---

## Decision 7 — One radiology record per storage key, impression history append-only, archive is a status flag

**Decision**: `RadiologyRecord.storageKey` is unique. A concurrent second attach hits that constraint and becomes `409 radiology.already_attached`. The author is `authorId` (a `User`), not a doctor-profile foreign key, because administrators may attach. Replacing the impression inserts a `RadiologyImpressionRevision` of the previous value (including null) and updates the current column in one transaction. The first insert does not write a revision. Archive and restore only flip `AVAILABLE` / `ARCHIVED`. No delete path exists for records, revisions, diagrams, points, or objects.

**Rationale**: FR-013's simultaneous-attach rule is a uniqueness race, so the database decides, as it did for appointment occupancy and reminder emission. FR-017 forbids a silent overwrite. Deleting objects is out of scope, so archive must not call `DeleteObject`.

**Alternatives considered**:

- **Check-then-insert without a unique constraint.** Rejected. Two requests can both see "no row" and both insert.
- **Storing impression history as a JSON array on the record.** Rejected. It is harder to make append-only and weaker under Constitution I than a row per revision.

---

## Decision 8 — The process refuses bad production credentials, and ensures the bucket on startup

**Decision**: Zod rejects production boot when the access key or secret equals `rustfsadmin`. On module init the storage adapter runs `HeadBucket` → `CreateBucket` if missing → `PutBucketCors` for `STORAGE_CORS_ORIGINS` (`PUT`, `GET`, `HEAD`; expose `ETag`). Init failure fails process startup. Request-time storage outages still map to `503 storage.unavailable` and do not write a radiology row (FR-035).

**Rationale**: FR-010 is a startup rule, not a request rule. A missing bucket would turn every upload into a confusing storage error; creating it once at boot matches PLAN.md. CORS is what makes the browser `PUT` in FR-008 possible. Failing init is safe because integration tests start RustFS before creating the Nest application, the same order `startInfrastructure()` uses for Postgres.

**Alternatives considered**:

- **Lazy bucket creation on the first upload.** Rejected. The first clinical upload would pay for, and might fail on, infrastructure setup.
- **Allowing the default credentials in production behind a flag.** Rejected by FR-010.
