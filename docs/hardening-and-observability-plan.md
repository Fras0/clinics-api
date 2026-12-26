# Hardening, Session Security, and Multi-Instance Observability Plan

**Date:** 2026-12-26  
**Status:** Planning only. Do not implement until this plan is accepted.  
**Scope:** Important issues found while comparing the running API with `PLAN.md`, reviewing security, inspecting logging, and discussing observability for more than one API instance.

`PLAN.md` functionality is already present. This plan covers the remaining clinic-readiness gaps: session control, account status, doctor PHI scope, production defaults, and observability that still works when several API copies share Postgres, Redis, and RustFS.

---

## 1. Goals

1. Sign-out ends the whole session, including the renewal token.
2. Suspended or missing accounts cannot call protected routes or renew.
3. A doctor can upload, attach radiology, or write diagrams only for a patient they treat, unless the caller is `ADMIN`.
4. Production refuses weak JWT configuration and does not expose the API catalog by default.
5. Every request can be followed across instances through structured logs, a request ID, health probes, and shared metrics/traces.
6. Background jobs and audit retention remain correct when more than one API instance is running.

## 2. Non-goals

These came up in the review and stay out of this plan:

- Lab-test attach, list, and download
- Admin APIs to create doctor, receptionist, or admin accounts
- Updating stale `PLAN.md`, `package.json`, and README copy
- Manual quickstart walkthroughs in specs 003 and 004
- Shipping Grafana, Loki, or Tempo inside this repository
- Changing chart storage from relational rows back to `jsonb`

## 3. Current state

| Area | What exists now | Why it is not enough |
| --- | --- | --- |
| Sign-out | `POST /api/v1/auth/signout` blocklists the current access `jti` in Redis | Spec 004 deliberately left the renewal lineage alive. A stolen 7-day renewal token can mint a new access token after logout. |
| Account status | Login rejects `SUSPENDED` | `JwtAuthGuard` trusts JWT claims. `/auth/renew` reloads role and skips status. `UsersService.requireActiveForVerification` is unused. |
| Doctor PHI writes | Medical records require the appointment doctor | Storage upload/confirm, radiology attach, and diagram create allow any `DOCTOR` for any patient. |
| JWT | HS256, two secrets, claim checks | Verify does not pin `algorithms: ['HS256']`. Startup does not require distinct secrets or reject placeholder secrets. |
| Docs | `/api/docs` defaults on, including production Compose | Catalog exposure is unnecessary in production. |
| Uploads | MIME and size are declared and signed | File bytes are never inspected. A renamed file can be stored as JPEG/PNG/PDF. |
| Logs | Nest `Logger` text on stdout; clinical reads write `ClinicalAccessAudit` | No request ID, no JSON logs, no admin audit query, retention years unused. Phase 0 deferred correlation IDs. |
| Health | Combined `/health` | Orchestrators need separate liveness and readiness. |
| Jobs | Follow-up reminder cron every 5 minutes; unique `DUE_REMINDER` index | Duplicate cron runs are mostly absorbed by the unique index, but every instance still scans. Audit purge does not exist. |
| Runtime | Production image runs as root; Redis in prod Compose has no password | Acceptable only on a tightly private network. |

Existing strengths to keep:

- Global JWT guard, Redis revocation fail-closed
- Refresh rotation with replay detection
- Redis locks, rate limits, revocation, and dashboard cache already shared across instances
- Private RustFS bucket, server-generated keys, signed `Content-Type` and `Content-Length`
- Clinical reads already scoped for medical records
- i18n error envelope, no stack traces to clients

## 4. Design decisions

### 4.1 Sign-out revokes the session lineage

**Decision:** Sign-out revokes the presented access token **and** the session lineage.

On `POST /api/v1/auth/signout`:

1. Keep the current Redis blocklist of the access `jti` until that token expires.
2. Mark every `ACTIVE` and `ROTATED` `RenewalCredential` for `auth.sessionId` as `REVOKED`.
3. Write Redis key `auth:revoked-session:{sessionId}` with TTL equal to `AUTH_ACCESS_TTL_SECONDS`, so any still-unexpired access token from an earlier renewal of the same session is rejected by every API instance.

`JwtAuthGuard` must reject a token when either the `jti` or the `sid` is revoked.

This changes spec 004 research D7, which left renewal tokens alive after sign-out. The new rule is: logout on a shared clinic workstation ends that session.

Renew after sign-out must return the existing generic `auth.renewal_invalid` response.

### 4.2 Every protected request reloads account state

**Decision:** After JWT verification and revocation checks, `JwtAuthGuard` loads `id`, `role`, and `status` from PostgreSQL.

Reject with the same generic 401 when:

- the user row is missing
- `status !== 'ACTIVE'`
- the database role differs from the token role

`/auth/renew` must apply the same status check before issuing a new pair. A suspended account’s lineage is revoked.

Do not put account status in Redis as the source of truth. PostgreSQL remains authoritative. A short Redis cache is allowed later if the extra query becomes expensive; it is not required for the first implementation.

### 4.3 Doctor writes require a treating relationship

**Decision:** Reuse the existing treating-doctor predicate: a non-cancelled `Appointment` pairing that doctor with the patient.

Apply it to:

- `POST /api/v1/storage/upload-permissions`
- `POST /api/v1/storage/files/confirm`
- `POST /api/v1/radiology-records`
- `POST /api/v1/diagnostic-diagrams`

Rules:

- `ADMIN` remains allowed for any existing patient
- `DOCTOR` is allowed only when the treating predicate is true
- `RECEPTIONIST` keeps the current clinic-appointment rule for upload and confirm
- Out-of-scope doctors receive the same not-found style refusal already used for storage, without revealing whether the patient exists

Radiology and diagram **reads** already use treating-doctor or authored-only scope. After this change, a doctor should no longer be able to author a record for an untreated patient and then read it back through the authored-only path.

Extract one shared helper, for example `src/common/access/treating-doctor.ts`, and use it from storage, radiology, diagrams, and the existing medical-record services. Do not keep four private copies of the same query.

### 4.4 JWT and production configuration

**Decision:** Tighten token verification and production boot.

- `TokenService.verifyAccess` and `verifyRenewal` pass `algorithms: ['HS256']`
- Startup fails if `AUTH_JWT_SECRET === AUTH_JWT_RENEWAL_SECRET`
- When `NODE_ENV=production`, startup fails if either secret equals the `.env.example` placeholders:
  - `change-me-access-secret-min-32-chars`
  - `change-me-renewal-secret-min-32-chars`
- Production default for `API_DOCS_ENABLED` becomes `false`. Local development may keep docs on.
- Add `helmet` for standard security headers
- Production Compose Redis stays unpublished; add `requirepass` from environment if Redis is reachable beyond the Compose network

### 4.5 Confirm uploaded bytes, not only declared MIME

**Decision:** After a successful `HeadObject`, read the first 16 bytes of the object with a ranged `GetObject` and check magic bytes:

- JPEG: `FF D8 FF`
- PNG: `89 50 4E 47 0D 0A 1A 0A`
- PDF: `%PDF`

Run this in `StorageService.confirm` and again in radiology attach. Mismatch uses the existing `storage.upload_mismatch` key. The API still never buffers the full file.

### 4.6 Observability for multiple instances

**Decision:** Each API process writes JSON logs to stdout. Shared collectors aggregate them. No instance writes local log files.

Every request gets:

- `requestId` from `X-Request-Id` when the caller sent a valid value, otherwise a generated UUID
- the same ID returned on the response as `X-Request-Id`
- the same ID on every log line for that request

Structured log fields:

- `time`, `level`, `service=clinics-api`, `instance`, `env`, `requestId`
- `method`, `route`, `statusCode`, `durationMs`
- `userId`, `sessionId`, `credentialId` when known
- `event` for auth, rate-limit, dependency, and job outcomes

Never log passwords, raw tokens, renewal tokens, clinical notes, diagnoses, prescription text, or file bytes.

Keep `ClinicalAccessAudit` as the compliance trail. Add:

- `GET /api/v1/admin/clinical-access-audits` for `ADMIN` only, paginated, filterable by patient, requester, resource, outcome, and time range
- a retention job that deletes rows older than `CLINICAL_AUDIT_RETENTION_YEARS`

Health:

- `GET /health/live` — process is up, no dependency checks
- `GET /health/ready` — PostgreSQL must be up; Redis down yields not-ready because booking, revocation, and rate limits depend on it
- keep `GET /health` as the current combined report for compatibility

Metrics and traces:

- Add OpenTelemetry in-process
- Export traces and metrics over OTLP to a collector outside this repo
- Instrument HTTP, Prisma, Redis, and S3/RustFS calls
- Put `requestId` on the active span

The first implementation can land JSON logs, request IDs, and split health probes before the full OTLP exporter, but the log schema must already include the fields traces will join on.

### 4.7 Multi-instance jobs

**Decision:** Use the existing Redis `DistributedLockService`.

- Reminder scan lock name: `job:follow-up-reminders`, TTL 4 minutes
- Audit retention lock name: `job:clinical-audit-retention`, TTL 10 minutes
- If the lock is held, the instance skips the run and logs `event=job_skipped`
- If Redis is down, skip the job and log `event=job_lock_unavailable`; do not run unlocked on every instance

The unique `DUE_REMINDER` index stays as the last line of defence.

### 4.8 Container runtime

**Decision:** Production image runs as the existing `node` user. Copy only production dependencies. Keep Prisma generate in the image because migrate remains an explicit operator command.

---

## 5. File map

### Create

| File | Responsibility |
| --- | --- |
| `src/common/access/treating-doctor.ts` | Shared treating-doctor query |
| `src/common/logging/request-id.middleware.ts` | Assign and echo `X-Request-Id` |
| `src/common/logging/json-logger.ts` | JSON Nest logger writing to stdout |
| `src/common/logging/request-log.interceptor.ts` | One completion log per request |
| `src/modules/health/health.controller.ts` | Add live/ready routes; keep `/health` |
| `src/modules/audit/clinical-audit-query.controller.ts` | Admin audit listing |
| `src/modules/audit/clinical-audit-query.service.ts` | Filtered audit reads |
| `src/modules/audit/clinical-audit-retention.scheduler.ts` | Locked retention job |
| `src/modules/storage/magic-bytes.ts` | JPEG/PNG/PDF signature checks |
| `src/observability/otel.ts` | OpenTelemetry bootstrap |
| `test/integration/auth-signout-lineage.integration.spec.ts` | Sign-out kills renew |
| `test/integration/auth-suspended-session.integration.spec.ts` | Suspended user cannot use or renew tokens |
| `test/integration/doctor-write-scope.integration.spec.ts` | Untreated doctor cannot upload/attach/chart |
| `test/integration/storage-magic-bytes.integration.spec.ts` | Declared MIME with wrong bytes is rejected |
| `test/integration/clinical-audit-query.integration.spec.ts` | Admin can list audits; other roles cannot |
| `test/unit/magic-bytes.spec.ts` | Signature helper |
| `test/unit/request-id.spec.ts` | Request ID accept/generate rules |
| `test/unit/jwt-verify-options.spec.ts` | HS256 pin |

### Modify

| File | Change |
| --- | --- |
| `src/modules/auth/auth.service.ts` | Sign-out revokes lineage; renew checks `ACTIVE` |
| `src/modules/auth/session-registry.service.ts` | `revokeSession(sessionId)` |
| `src/modules/auth/revocation-registry.service.ts` | Session-level Redis revocation |
| `src/modules/auth/token.service.ts` | Pin `HS256` |
| `src/common/guards/jwt-auth.guard.ts` | Check session revocation and DB status/role |
| `src/modules/storage/storage.service.ts` | Treating-doctor check; magic-byte confirm |
| `src/modules/storage/object-storage.ts` | Ranged get for magic bytes |
| `src/modules/storage/rustfs-object-storage.ts` | Implement ranged get |
| `src/modules/radiology/radiology.service.ts` | Treating-doctor check on attach; magic bytes |
| `src/modules/diagnostic-diagrams/diagnostic-diagrams.service.ts` | Treating-doctor check on create |
| `src/modules/follow-ups/follow-up-reminder.scheduler.ts` | Redis job lock |
| `src/config/env.schema.ts` | Distinct secrets, production placeholder rejection, docs default |
| `src/main.ts` | JSON logger, helmet, optional OTEL start |
| `src/configure-http-app.ts` | Request ID middleware |
| `src/app.module.ts` | Register logging, audit query, retention scheduler |
| `Dockerfile` | Non-root runner |
| `docker-compose.prod.yml` | `API_DOCS_ENABLED` default false; optional Redis password |
| `.env.example` | Document new production constraints |
| `src/i18n/en/*.json`, `src/i18n/ar/*.json` | Any new user-facing keys |
| `specs/004-rbac-token-revocation/spec.md` | Record the sign-out lineage change |

No Prisma migration is required for session revoke: `RenewalCredential.status` already includes `REVOKED`. Audit query and retention use the existing `ClinicalAccessAudit` table.

---

## 6. Implementation waves

Do the waves in order. Each wave must leave the suite green.

### Wave A — Session and account security

Highest impact. Shared clinic workstations and stolen tokens are the immediate risk.

- [ ] A1. Add failing integration tests: after sign-out, the old access token is 401 **and** `/auth/renew` with the old renewal token is 401
- [ ] A2. Implement session lineage revoke plus Redis `auth:revoked-session:{sid}`
- [ ] A3. Make `JwtAuthGuard` reject revoked session IDs
- [ ] A4. Add failing tests: suspend a user in the database; existing access token is 401; renew is 401
- [ ] A5. Load user status and role in the guard and in `renew`
- [ ] A6. Pin JWT verify to HS256; reject identical or placeholder production secrets
- [ ] A7. Update spec 004 assumptions and the sign-out integration tests

**Wave A done when:** logout ends renew, suspended users cannot continue a session, and JWT verify rejects non-HS256 tokens.

### Wave B — PHI write scope and upload integrity

- [ ] B1. Add the shared treating-doctor helper and unit tests
- [ ] B2. Add failing integration tests: doctor with no appointment cannot upload, confirm, attach radiology, or create a diagram for that patient
- [ ] B3. Enforce the helper on those four write paths; keep admin allowed
- [ ] B4. Add magic-byte helper tests for JPEG, PNG, PDF, and a text file renamed to `.jpg`
- [ ] B5. Check magic bytes on confirm and radiology attach
- [ ] B6. Re-run storage, radiology, and diagram integration suites

**Wave B done when:** an untreated doctor cannot create new PHI objects for that patient, and a mismatched file body cannot be confirmed.

### Wave C — Production defaults and runtime

- [ ] C1. Default production docs to off; keep a test that docs-off returns the existing localized 404
- [ ] C2. Add Helmet in `main.ts`
- [ ] C3. Run the production image as `node`
- [ ] C4. Document production secret, docs, and Redis password requirements in `.env.example` and README

**Wave C done when:** a production boot with example JWT secrets or `rustfsadmin` fails, docs are off unless explicitly enabled, and the container is non-root.

### Wave D — Observability and multi-instance jobs

- [ ] D1. Add request ID middleware and JSON logger
- [ ] D2. Log request completion with method, route, status, duration, request ID, and user/session IDs when present
- [ ] D3. Convert existing auth, guard, and rate-limit logs to the same JSON event shape
- [ ] D4. Add `/health/live` and `/health/ready`; keep `/health`
- [ ] D5. Point the production Compose healthcheck at `/health/ready`
- [ ] D6. Lock the reminder cron with Redis
- [ ] D7. Add admin audit query endpoint, i18n keys, and integration tests
- [ ] D8. Add locked audit retention job using `CLINICAL_AUDIT_RETENTION_YEARS`
- [ ] D9. Add OpenTelemetry HTTP/Prisma/Redis/S3 instrumentation and OTLP export behind `OTEL_EXPORTER_OTLP_ENDPOINT`

**Wave D done when:** two local API processes produce joinable JSON logs for the same request ID, readiness fails when Postgres is down, only one instance runs the reminder job, and an admin can query clinical access audits.

---

## 7. Test plan

Follow the constitution: failing tests first, real Postgres/Redis/RustFS in integration tests, English and Arabic keys for every new user-facing message.

### Auth

- Sign in, sign out, reuse access token → 401
- Sign in, sign out, call `/auth/renew` with the renewal token → 401
- Sign in on two sessions, sign out one, the other session still works
- Suspend user, call `/auth/me` with the old access token → 401
- Suspend user, renew → 401
- Token signed with a non-HS256 algorithm → 401

### PHI scope

- Treating doctor can upload, confirm, attach, and create a diagram
- Untreated doctor receives not-found and creates no row
- Admin can still attach for any patient
- Receptionist upload rule stays clinic-appointment based

### Uploads

- JPEG bytes declared as `image/jpeg` confirm successfully
- Text bytes declared as `image/jpeg` fail confirm with `storage.upload_mismatch`

### Observability

- Response includes `X-Request-Id`
- Incoming valid `X-Request-Id` is reused
- `/health/live` returns 200 when the process is up
- `/health/ready` returns 503 when Postgres is unreachable
- Non-admin calling the audit list receives 403
- Admin audit list returns granted and refused rows and never returns clinical note text

### Jobs

- Two overlapping reminder scans still produce one `DUE_REMINDER` row
- Retention deletes only rows older than the configured years

Quality gates after each wave:

```bash
npm run typecheck
npm run lint
npm test
npm run test:integration
```

---

## 8. Multi-instance checklist

Before running more than one API container:

- [ ] Redis is shared by every instance
- [ ] PostgreSQL is shared by every instance
- [ ] JWT secrets are identical across instances
- [ ] `STORAGE_PUBLIC_ENDPOINT` is the host clients use, not the internal Docker name
- [ ] Logs go to stdout as JSON and include `instance` plus `requestId`
- [ ] Readiness, not liveness, controls traffic
- [ ] Reminder and retention jobs take a Redis lock
- [ ] Rate-limit, revocation, booking lock, and dashboard cache keys stay in Redis
- [ ] No instance stores session or audit state only in memory

---

## 9. Suggested order of delivery

1. Wave A, because logout and suspension currently do not do what a clinic expects
2. Wave B, because doctors can currently write PHI for untreated patients
3. Wave D1–D6, because multi-instance operation needs request IDs, JSON logs, readiness, and job locks
4. Wave C, because production defaults and container user are deploy-time hardening
5. Wave D7–D9, because audit query, retention, and OTLP complete the observability story

---

## 10. Acceptance

This plan is complete when all of the following are true:

- Sign-out makes both the access token and the renewal token unusable on every instance
- A suspended account cannot use an existing access token or renew
- A doctor cannot upload, attach radiology, or create a diagram for a patient they have never treated
- Confirmed files match JPEG, PNG, or PDF magic bytes
- Production refuses placeholder JWT secrets, identical JWT secrets, and default RustFS credentials
- Production docs stay off unless explicitly enabled
- Logs are JSON, carry a request ID, and contain no secrets or clinical text
- `/health/live` and `/health/ready` exist; Compose uses readiness
- Reminder and audit-retention jobs run on one instance at a time
- Admins can query `ClinicalAccessAudit`; retention uses `CLINICAL_AUDIT_RETENTION_YEARS`
- `npm run typecheck`, `npm run lint`, `npm test`, and `npm run test:integration` pass
