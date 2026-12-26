# Quickstart: Validating Clinic Hardening, Session Security & Multi-Copy Observability

**Feature**: `010-hardening-session-observability` | **Branch**: `010-hardening-session-observability`

How to prove this feature works. Request shapes live in [contracts/](./contracts/). Stored state lives in [data-model.md](./data-model.md).

## Prerequisites

- Node.js 24 (`>=24.0.0 <25.0.0`) and npm
- Docker running. Testcontainers starts Postgres, Redis, and RustFS
- `npm ci` already done
- Apply the new Prisma migration before integration tests that load a live user

## Setup

```bash
npm ci
npx prisma generate
npx prisma migrate deploy
```

## Automated proof

Unit project, red first for the pure files:

```bash
npm test -- --testPathPattern=magic-bytes|request-id|jwt-verify|treating-doctor
```

Integration project, against real stores:

```bash
npm run test:integration -- --testPathPattern=auth-signout-lineage|auth-suspended-session|doctor-write-scope|storage-magic-bytes|clinical-audit-query|health-ready
```

`npm test` and `npm run test:integration` remain the full gates. `test/unit/i18n-parity.spec.ts` fails if a new key is missing in either language.

## What the suites must show

### Session

- Sign in, sign out, reuse the access token → `401`
- Sign in, sign out, renew with the old renewal token → `401` `auth.renewal_invalid`
- Sign in on two sessions, sign out one, the other session still works
- After a renewal, sign out, the earlier access token is `401`

### Account status

- Suspend the user in the database; existing access token → `401`; renew → `401`
- Reactivate the user; the old access and renewal credentials still fail
- Suspend and reactivate with no request in between; old credentials still fail
- A token signed with a non-HS256 algorithm → `401`

### Doctor writes and uploads

- Treating doctor can upload, confirm, attach radiology, and create a diagram
- Untreated doctor receives not-found and creates no row
- Admin can still attach for any patient
- Receptionist upload rule stays clinic-appointment based
- JPEG bytes declared as `image/jpeg` confirm
- Text bytes declared as `image/jpeg` fail confirm with `storage.upload_mismatch`

### Production defaults

- Identical JWT secrets fail startup
- Production placeholder JWT secrets fail startup
- Production with `API_DOCS_ENABLED` unset leaves `/api/docs` as `404` `docs.unavailable`
- Local development with the variable unset still serves the catalog

### Observability and jobs

- Response includes `X-Request-Id`; a valid incoming value is reused
- `/health/live` returns `200` when the process is up
- `/health/ready` returns `503` when Postgres or Redis is unreachable
- Non-admin audit list → `403`
- Admin audit list returns granted and refused rows, never clinical note text, and does not insert a new audit row
- Two overlapping reminder scans still produce one `DUE_REMINDER` row
- Retention deletes only rows older than the configured years

## Manual multi-copy check

Start two API processes against the same Postgres, Redis, and RustFS. Send one request with `X-Request-Id: check-1`. Both copies' JSON logs can be searched for that id. Only one copy runs the reminder job.

## Quality gates

```bash
npm run typecheck
npm run lint
npm test
npm run test:integration
```
