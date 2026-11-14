# Quickstart: Validating Radiology Files & Diagnostic Diagrams

**Feature**: `007-radiology-diagnostic-diagrams` | **Branch**: `007-radiology-diagnostic-diagrams`

How to run this feature and prove it works. Request shapes live in [contracts/](./contracts/). Tables and checks live in [data-model.md](./data-model.md).

## Prerequisites

- Node.js 24 (`>=24.0.0 <25.0.0`) and npm
- Docker running. Testcontainers starts `postgres:16`, `redis:7`, and `rustfs/rustfs:1.0.5`
- `npm ci` already done

The integration suite provisions its own containers. A local compose stack is only needed for manual checks.

## Setup

```bash
npm ci
npx prisma generate
```

Add the storage variables to `.env` (see `.env.example` once the feature lands). Development defaults:

```bash
STORAGE_ENDPOINT=http://localhost:9000
STORAGE_PUBLIC_ENDPOINT=http://localhost:9000
STORAGE_REGION=us-east-1
STORAGE_BUCKET=clinics
STORAGE_ACCESS_KEY=rustfsadmin
STORAGE_SECRET_KEY=rustfsadmin
STORAGE_FORCE_PATH_STYLE=true
STORAGE_PRESIGN_EXPIRY_SECONDS=900
STORAGE_MAX_FILE_SIZE_BYTES=52428800
STORAGE_CORS_ORIGINS=http://localhost:3000
```

`NODE_ENV=production` with `rustfsadmin` must refuse to start (FR-010). Do not use those credentials outside development and test.

Start the dev dependencies, including RustFS:

```bash
docker compose up -d
npm run db:migrate:dev
npm run db:seed
```

RustFS listens on `9000` (S3) and `9001` (console). The compose health check is `GET http://localhost:9000/health`. The API creates the private `clinics` bucket and its CORS rule on startup.

## Verification gates

Run these in order. All four must pass before the feature is complete.

```bash
npm run typecheck
npm run lint
npm test
npm run test:integration
```

`npm test` covers the pure rules with no Docker:

- storage key grammar, MIME-to-extension, display-name cleaning, Content-Disposition
- diagram rules: future time, point after `recordedAt`, duplicate instant, duplicate label, radar length, inverted band, 500 cap, blank unit
- radiology list scope: all / authored-only / none

`npm run test:integration` covers the guarantees that need real Postgres and real RustFS:

| Suite | Proves |
|---|---|
| `storage-presign.integration.spec.ts` | Presign `PUT` of a small JPEG, confirm match, `PUT` with the wrong `Content-Type` or size is rejected, confirm then reports mismatch or not-found. A lab-test key confirms and is refused as a radiology attach |
| `radiology-records.integration.spec.ts` | Attach, wrong patient prefix, missing object, second attach and a concurrent pair leave one row, impression history including a clear, archive still downloads |
| `radiology-access.integration.spec.ts` | Patient sees only their rows; treating doctor sees all; author-only doctor sees their rows; unrelated doctor and receptionist get 404 or 403 as the contract states; download name is the display name; link is absent from the row |
| `diagnostic-diagrams.integration.spec.ts` | One chart of each kind, line points come back oldest first, invalid bodies store nothing, charts are not updatable |
| `radiology-audit.integration.spec.ts` | One audit row per granted staff read and per refusal; none for a patient reading their own list (SC-012) |

## Manual path

With the API and compose stack up, and a seeded doctor and patient:

1. `POST /api/v1/storage/upload-permissions` as the doctor with a small PNG, category `RADIOLOGY`.
2. `PUT` the bytes to `uploadUrl` with the returned `Content-Type` and `Content-Length`.
3. `POST /api/v1/storage/files/confirm` with the `storageKey`. Expect `200`.
4. `POST /api/v1/radiology-records` with scan type, body part, and the same key, type, and size.
5. `GET /api/v1/patients/{patientId}/radiology-records` as that patient. Expect the record and a `download.url`. `GET` that URL and expect the same bytes and the cleaned display name.
6. Repeat the list as a different patient. Expect `404`.
7. `POST /api/v1/diagnostic-diagrams` with two glucose points, the later one first. Read the chart back and expect the earlier point first.

Expected timings from the spec, checked by the integration suite rather than by hand: permission plus confirm of a file at or under 10 MB in under a minute (SC-001); a radiology or diagram page in under 3 seconds (SC-007, SC-008).

## Out of scope for this run

Lab-test files are confirmed and then left in the bucket. Nothing lists or downloads them. Orphan radiology objects that were never attached are also left in place. DICOM, deletes, and chart image rendering are not part of this feature.
