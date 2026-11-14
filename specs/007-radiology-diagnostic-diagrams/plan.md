# Implementation Plan: Radiology Files & Diagnostic Diagrams

**Branch**: `007-radiology-diagnostic-diagrams` | **Date**: 2026-11-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/007-radiology-diagnostic-diagrams/spec.md`

## Summary

Deliver Phase 4 of the roadmap (PLAN.md SPEC-040/041/042) as three modules on the existing NestJS monolith. `storage` issues short-lived direct-to-bucket upload permissions and confirms the object afterwards. `radiology` attaches a confirmed radiology object to a patient and serves fresh download links. `diagnostic-diagrams` records immutable line, bar, and radar charts. Clinical reads reuse the Phase 3 audit interceptor.

Three decisions carry the weight. **Files stay in pinned RustFS (`rustfs/rustfs:1.0.5`) and never enter the Node process**; the AWS SDK v3 talks to it in path style, with checksums only when required, and presigns against the browser-reachable host. **There is no upload table.** The object key is the file identity, and the cleaned display name is stored only on the radiology record, which is what the clarification session required. **Charts are relational rows, not a `jsonb` blob.** The clarification session closed the three shapes, and Constitution II can then enforce unique instants and unique labels in PostgreSQL. That is a deliberate deviation from PLAN.md's GIN-indexed JSON sketch, recorded in [research.md](./research.md) Decision 4, for the same reason Phase 3 stored vitals as typed columns.

Confidentiality matches Phase 3: a caller who must not see a patient's files gets `404`, a role that cannot perform the operation at all gets `403`. Download links are presigned `GET`s computed on each read, named with the cleaned display name, and never written to the database.

## Technical Context

**Language/Version**: TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`, zero implicit `any`) on Node.js 24 LTS (`>=24.0.0 <25.0.0`)

**Primary Dependencies**: NestJS 11, Prisma 7 / `@prisma/client` 7, `nestjs-i18n` 10, `class-validator` 0.15 + `class-transformer` 0.5, plus new runtime packages `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`. Dev image `rustfs/rustfs:1.0.5`. Redis is not used. Luxon stays behind `src/common/time/clinic-time.ts` and this feature does not call it.

**Storage**: PostgreSQL 16 via Prisma for radiology records, impression revisions, and chart rows (5 models, 3 enums, one migration, hand-written `CHECK`s for size, MIME, and reference bands). Object bytes in a private RustFS bucket. No upload-intent table and no `jsonb` payload.

**Testing**: Jest 30 unit project (`npm test`) for pure key, name, disposition, diagram, and access rules. Supertest 7 / Testcontainers 11 integration project (`npm run test:integration`) against real `postgres:16` and real `rustfs/rustfs:1.0.5`. The S3 adapter is faked only in unit tests. The presign round trip is never mocked.

**Target Platform**: Linux containers; API under the `api/v1` prefix

**Performance Goals**: Permission, upload, and confirm of a file of 10 MB or less in under 1 minute (SC-001). A radiology page, including fresh download links, in under 3 seconds (SC-007). A diagram page for 5 years of charts in under 3 seconds (SC-008)

**Constraints**: Zero cross-patient reads (SC-006), as `404`. Every staff read and every refusal audited once; patient self-reads not audited (SC-012). Disallowed MIME or size rejected before a permission exists (SC-002). Type or size mismatch never becomes a radiology row (SC-003, SC-004). Two concurrent attaches of one key produce one row (SC-005). Download links expire in 15 minutes and are not stored (SC-007). Every new message key exists in English and Arabic (SC-011). Page size hard-capped at 100. Production boot refuses the published default RustFS credentials (FR-010)

**Scale/Scope**: Same practice size as Phase 3. Object volume is clinical images and PDFs, default cap 50 MB each. Roughly 30 new source files across 3 modules, 4 pure-function unit specs, and 5 integration suites. No changes to auth, scheduling, prescriptions, follow-ups, or medical-record writes. Audit gains two resource names and no new table.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|-----------|-----------|--------|
| I. Strict Type Safety | Scan type, file status, and diagram category are Prisma enums. Chart numbers are `Decimal`, not `unknown` JSON. The storage key parser returns a discriminated result, not `any`. The S3 adapter is an interface; call sites do not see SDK output types they have not narrowed. No `any` planned. | PASS |
| II. Relational Data Integrity | One radiology row per object key is `@@unique`. One line instant per chart and one label per chart are `@@unique`. Impression replacement plus its revision is one transaction. Diagram header plus children is one transaction. Reference-band pairing and ordering are `CHECK` constraints. File bytes are not relational state; the spec forbids storing them in Postgres. Redis is unused. | PASS |
| III. Validation at the Boundary | Upload, attach, impression, status, and diagram bodies are typed DTOs on the global `I18nValidationPipe` (`whitelist: true`). Cross-field diagram rules live in `diagram-rules.ts` and are invoked by a class-validator constraint, so they still fail as `400` before the service inserts. Query DTOs extend `PaginationQueryDto`, which already rejects `pageSize` above 100. | PASS |
| IV. Test-First Development (NON-NEGOTIABLE) | Key grammar, display-name cleaning, Content-Disposition, diagram rules, and radiology list scope are dependency-free files with red-first unit specs. Bucket behavior, presign rejection, unique-key races, audit completeness, and access matrices run against Testcontainers Postgres and RustFS. The database engine and RustFS are not mocked in those tests. | PASS |
| V. Localization First (EN & AR) | New keys under `errors.storage`, `errors.radiology`, and `errors.diagrams`, plus `validation.radiology.*` and `validation.diagrams.*`, in both locales. Catalog in [contracts/i18n-keys.md](./contracts/i18n-keys.md). `i18n-parity.spec.ts` stays the gate. Download filenames may be Arabic; they are data, not message strings, and use RFC 5987 `filename*`. | PASS |
| Normative Tech Stack | NestJS, PostgreSQL+Prisma, Redis (unchanged, unused here), nestjs-i18n, Jest+Supertest+Testcontainers. The AWS SDK and RustFS are additive. They do not replace Postgres as the system of record. Recorded in Complexity Tracking. | PASS |

**Gate result**: No unjustified violations. Complexity Tracking records the new object store and the departure from PLAN.md's `jsonb`/GIN sketch. **Post-design re-check (after Phase 1): still clean.** Contracts introduce no second audit pipeline, no file proxy through Nest, no untyped JSON column, and no uniqueness rule that a Prisma `@@unique` or a `CHECK` could have enforced but did not. Child-row counts (radar minimum, 500 cap) stay in the boundary validator because a `CHECK` cannot see them without a trigger, which Phase 3 already rejected.

## Project Structure

### Documentation (this feature)

```text
specs/007-radiology-diagnostic-diagrams/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── storage-http-api.md
│   ├── radiology-http-api.md
│   ├── diagnostic-diagrams-http-api.md
│   ├── internal-services.md
│   └── i18n-keys.md
├── checklists/
│   └── requirements.md  # Spec quality checklist (passing 16/16)
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
prisma/
├── schema.prisma                                   # EXTENDED — 5 models, 3 enums (see data-model.md)
└── migrations/
    └── 2026XXXXXXXXXX_init_radiology_diagrams/
        └── migration.sql                           # NEW — DDL + CHECK constraints

docker-compose.yml                                  # EXTENDED — rustfs/rustfs:1.0.5, ports 9000/9001, named volume, health check
.env.example                                        # EXTENDED — STORAGE_* variables

src/
├── config/
│   ├── env.schema.ts                               # EXTENDED — STORAGE_* and production credential refine
│   └── configuration.ts                            # EXTENDED — storage config block
├── common/audit/
│   └── clinical-audit.decorator.ts                 # EXTENDED — RADIOLOGY_RECORD, DIAGNOSTIC_DIAGRAM
├── modules/storage/
│   ├── storage.module.ts                           # NEW
│   ├── storage.controller.ts                       # NEW — upload permission, confirm
│   ├── storage.service.ts                          # NEW — scope, presign, confirm
│   ├── rustfs-object-storage.ts                    # NEW — S3 adapter, bucket bootstrap
│   ├── object-storage.ts                           # NEW — adapter interface
│   ├── storage-key.ts                              # NEW — PURE key build/parse
│   ├── display-name.ts                             # NEW — PURE cleaning
│   ├── content-disposition.ts                      # NEW — PURE RFC 5987 header
│   ├── errors.ts                                   # NEW
│   └── dto/
├── modules/radiology/
│   ├── radiology.module.ts                         # NEW
│   ├── radiology.controller.ts                     # NEW — attach, list, impression, status
│   ├── radiology.service.ts                        # NEW
│   ├── radiology-access.ts                         # NEW — PURE list/mutate scope
│   ├── errors.ts                                   # NEW
│   └── dto/
├── modules/diagnostic-diagrams/
│   ├── diagnostic-diagrams.module.ts               # NEW
│   ├── diagnostic-diagrams.controller.ts           # NEW — create, list
│   ├── diagnostic-diagrams.service.ts              # NEW
│   ├── diagram-rules.ts                            # NEW — PURE dataset rules
│   ├── errors.ts                                   # NEW
│   └── dto/
├── i18n/en/{errors,validation}.json                # EXTENDED
├── i18n/ar/{errors,validation}.json                # EXTENDED
└── app.module.ts                                   # EXTENDED — register Storage, Radiology, DiagnosticDiagrams

test/
├── unit/
│   ├── storage-key.spec.ts                         # NEW (red first)
│   ├── display-name.spec.ts                        # NEW (red first) — cleaning + Content-Disposition
│   ├── diagram-rules.spec.ts                       # NEW (red first)
│   └── radiology-access.spec.ts                    # NEW (red first)
└── integration/
    ├── storage-presign.integration.spec.ts         # NEW — real RustFS round trip
    ├── radiology-records.integration.spec.ts       # NEW — attach rules, concurrency, impression, archive
    ├── radiology-access.integration.spec.ts        # NEW — SC-006, download name, empty list
    ├── diagnostic-diagrams.integration.spec.ts     # NEW — three kinds, order, rejection stores nothing
    └── radiology-audit.integration.spec.ts         # NEW — SC-012
```

**Structure Decision**: Single NestJS monolith, three modules matching the spec's three stories: permission and confirm, radiology record, diagnostic chart. `storage` owns the SDK so radiology never imports AWS types; it asks `StorageService` to confirm and to presign a download. `diagnostic-diagrams` does not depend on `storage`. Pure rules sit in files with no Nest imports, the same split as `clinical-access.ts` and `vital-ranges.ts`.

The existing `docker-compose.yml` gains the RustFS service instead of a second compose file, so one `docker compose up` brings Postgres, Redis, and the object store. Phase 6 still owns the production image build.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| New runtime dependencies `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`, and a RustFS service beside Postgres | FR-008 says the API must not accept file bytes, and FR-009 says objects are private. Postgres cannot hand a browser a 15-minute upload permission for a 50 MB image without either proxying the bytes or delegating to an object store. PLAN.md already selected RustFS and forbade MinIO. The SDK is the S3 client; it is not a second system of record. Clinical facts remain rows in Postgres. | Proxying uploads through Nest violates FR-008 and pins large buffers on the API process. Storing bytes in a `bytea` column bloats backups and still cannot offer a direct browser upload. MinIO is the alternative PLAN.md rejects. |
| Charts are normalized tables instead of PLAN.md's `jsonb` column and GIN index | The clarification session closed line, bar, and radar to fixed shapes and added uniqueness rules (one instant per line chart, one label per bar or radar chart). Constitution II requires those rules in the database. A btree on `(patientId, category, recordedAt)` answers the only list filter the spec defines, so a GIN index would index a document nobody queries. | Keeping `jsonb` would leave duplicate instants and duplicate labels as application checks, which is the failure mode Constitution II exists to prevent. A GIN index kept only for roadmap fidelity costs writes and protects no query in this spec. |
| Hand-written `CHECK` constraints in the Prisma migration | Prisma's schema language cannot say "both band ends are null or `lower <= upper`", nor "a non-line chart has no series band", nor "MIME is one of three strings". Constitution II wants those invariants in PostgreSQL, not only in class-validator. | Application-only checks miss any future writer that bypasses the DTO. Triggers were rejected in Phase 3 because they are invisible to Prisma and to the unit suite. Counts that a `CHECK` cannot see (minimum radar axes, 500 cap) stay in `diagram-rules.ts` and are called out in the constitution re-check rather than smuggled into a trigger. |
