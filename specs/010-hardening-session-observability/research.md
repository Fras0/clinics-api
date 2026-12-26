# Phase 0 Research: Clinic Hardening, Session Security & Multi-Copy Observability

**Feature**: `010-hardening-session-observability` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)

This document resolves every technical unknown in the Technical Context of [plan.md](./plan.md). Each decision records what was chosen, why, and what was rejected.

---

## Decision 1 — Sign-out revokes the access `jti`, the session lineage, and a Redis session key

**Decision**: `POST /api/v1/auth/signout` keeps the existing Redis blocklist of the presented access `jti` until that token expires, then:

1. Marks every `ACTIVE` and `ROTATED` `RenewalCredential` for `auth.sessionId` as `REVOKED` in PostgreSQL.
2. Writes Redis `auth:revoked-session:{sessionId}` with TTL `AUTH_ACCESS_TTL_SECONDS`.

`JwtAuthGuard` rejects a verified access token when either the `jti` or the `sid` is revoked. Renew after sign-out returns the existing generic `auth.renewal_invalid` result. A second independent session of the same account is untouched.

This changes spec 004 research D7, which left the renewal lineage alive after sign-out.

**Rationale**: FR-001 through FR-005 require logout on a shared workstation to kill both the current access token and the seven-day renewal token, including earlier access tokens from the same session, on every API copy and after restart. PostgreSQL is the system of record for renewal credentials. Redis carries the short-lived session block so earlier access tokens die before their natural expiry.

**Alternatives considered**:

- **Keep spec 004: revoke only the presented `jti`.** Rejected. A stolen renewal token can mint a new pair after logout.
- **Revoke every session of the account on sign-out.** Rejected. FR-004 keeps other devices signed in.
- **Store session revocation only in Redis.** Rejected. Renewal credentials live in PostgreSQL and must stay revoked after Redis TTL expiry.

---

## Decision 2 — Every protected request reloads the live account; suspension bumps `sessionsInvalidBefore`

**Decision**: After JWT verification and revocation checks, `JwtAuthGuard` loads `id`, `role`, `status`, and `sessionsInvalidBefore` from PostgreSQL. It answers the same generic `401` / `auth.access_invalid` when the user is missing, `status !== ACTIVE`, the database role differs from the token role, or the token `iat` is earlier than `sessionsInvalidBefore`.

`User.sessionsInvalidBefore` is a new non-null timestamp, defaulting to epoch for existing rows so the migration does not sign everyone out. A PostgreSQL trigger sets `sessionsInvalidBefore = now()` whenever `User.status` changes. That covers suspend and later reactivation even if no request arrived while the account was suspended, and even though this feature adds no suspend API.

When the guard observes `SUSPENDED`, it also revokes every renewal lineage of that user. `/auth/renew` applies the same live-account and `sessionsInvalidBefore` checks before issuing a new pair.

PostgreSQL remains authoritative. No Redis cache of account status in this feature.

**Rationale**: FR-007 through FR-010 and clarified FR-008a require live status, live role, and permanent death of credentials issued before reactivation. Checking status only while the row is `SUSPENDED` would let unused tokens revive after reactivation. A status-change trigger records the cutoff without adding an administrator suspend operation (FR-046).

**Alternatives considered**:

- **Trust JWT claims until expiry.** Rejected. That is the current gap.
- **Revoke lineages only when a request arrives while suspended.** Rejected. FR-008a requires old credentials to stay dead even if no request arrived during suspension.
- **Compare token `iat` with `User.updatedAt`.** Rejected. Unrelated profile updates would sign the user out.
- **Redis cache of status as the source of truth.** Rejected. FR-009 keeps PostgreSQL authoritative.

---

## Decision 3 — JWT verify pins HS256; identical secrets fail everywhere; placeholder secrets fail in production

**Decision**: `TokenService.verifyAccess` and `verifyRenewal` pass `algorithms: ['HS256']`. Startup fails in every environment if `AUTH_JWT_SECRET === AUTH_JWT_RENEWAL_SECRET`. When `NODE_ENV=production`, startup also fails if either secret equals the `.env.example` placeholders `change-me-access-secret-min-32-chars` or `change-me-renewal-secret-min-32-chars`.

**Rationale**: FR-011, FR-021, and FR-022. Pinning the algorithm stops a token signed with another method from being accepted. Distinct secrets keep access and renewal proofs from being interchangeable. Placeholder rejection is production-only so local `.env.example` remains usable.

**Alternatives considered**:

- **Leave algorithm unpinned.** Rejected. FR-011 requires only the issuing method.
- **Reject placeholders in development.** Rejected. Local setup uses those published example values.

---

## Decision 4 — Doctor writes reuse one treating-doctor helper

**Decision**: Add `src/common/access/treating-doctor.ts` with the existing predicate: a non-cancelled `Appointment` pairing that doctor with the patient. Use it from storage upload/confirm, radiology attach, diagnostic-diagram create, and the existing medical-record / radiology / diagram read helpers.

- `ADMIN` remains allowed for any existing patient.
- `DOCTOR` is allowed only when the predicate is true.
- `RECEPTIONIST` keeps the clinic-appointment rule for upload and confirm.
- Out-of-scope doctors receive the existing storage not-found refusal.

**Rationale**: FR-012 through FR-016. The read path already uses this predicate. Four private copies would drift.

**Alternatives considered**:

- **Require a completed appointment.** Rejected. The existing treating rule is any non-cancelled appointment, including scheduled, in-progress, completed, and no-show.
- **Keep “any doctor may upload for any patient”.** Rejected by FR-012.

---

## Decision 5 — Confirm and radiology attach inspect the first 16 object bytes

**Decision**: After a successful `HeadObject`, `ObjectStorage.readPrefix(key, 16)` performs a ranged `GetObject`. `magic-bytes.ts` accepts JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, and PDF `%PDF`. `StorageService.confirm` and radiology attach both run the check. Mismatch uses existing `storage.upload_mismatch`. The API never buffers the full file. A mismatch leaves the object in storage, matching the existing type/size mismatch behaviour.

**Rationale**: FR-017 through FR-020. Declared MIME is not enough. Sixteen bytes cover the longest of the three signatures.

**Alternatives considered**:

- **Trust the signed Content-Type only.** Rejected. A renamed file currently confirms.
- **Download the whole object to inspect it.** Rejected. FR-019 forbids holding the complete file.
- **Delete the object on mismatch.** Rejected. Existing mismatch handling does not delete; this feature reuses that result.

---

## Decision 6 — Production catalog defaults off; Helmet; non-root image; Redis password

**Decision**:

- `API_DOCS_ENABLED` stays optional. When unset, development and test default to `true`; production defaults to `false`. An explicit value always wins.
- `helmet` is applied in HTTP bootstrap. When the catalog is on, Content-Security-Policy is disabled so Swagger UI can run; other Helmet headers still apply.
- The production image runs as the existing `node` user and copies production dependencies. Prisma generate stays in the image because migrate remains an explicit operator command.
- Production Compose keeps Redis unpublished and starts it with `requirepass` from `REDIS_PASSWORD`. Production boot fails if `REDIS_PASSWORD` is missing. `REDIS_URL` includes that password.

**Rationale**: FR-024 through FR-027. Spec 009 defaulted the catalog on in every environment; this feature changes the production default only.

**Alternatives considered**:

- **Leave the catalog on in production.** Rejected by FR-024.
- **Require a Redis password only if the port is published.** Rejected. FR-027 requires a password in the production package.
- **Run the container as root.** Rejected by FR-026.

---

## Decision 7 — Request ID, JSON logs, and split health probes

**Decision**: Middleware assigns `X-Request-Id`. A caller value is reused when it is 1–128 characters of letters, digits, hyphen, or underscore; otherwise a UUID is generated. The same value is returned on the response and stored on the request for later logs and traces.

A JSON Nest logger writes one object per line to stdout. Request completion logs include `time`, `level`, `service=clinics-api`, `instance`, `env`, `requestId`, `method`, `route`, `statusCode`, `durationMs`, and `userId` / `sessionId` / `credentialId` when known. Auth, rate-limit, dependency, and job outcomes use the same shape plus `event`. Passwords, raw tokens, clinical notes, diagnoses, prescription text, and file bytes are never logged.

`instance` is `INSTANCE_ID` when set, otherwise the process hostname.

Health:

- `GET /health/live` — process up, no dependency checks, `200`.
- `GET /health/ready` — `200` only when PostgreSQL and Redis are both up; otherwise `503`.
- `GET /health` — unchanged combined report.

All three probes stay public, unversioned, and exempt from request limits. Production Compose healthcheck moves to `/health/ready`. Global prefix exclude and rate-limit classification are updated so `/health/live` and `/health/ready` are not treated as clinic operations.

**Rationale**: FR-028 through FR-034. Orchestrators need liveness separate from readiness. Redis down is not-ready because booking locks, revocation, and rate limits depend on it.

**Alternatives considered**:

- **Keep only combined `/health`.** Rejected. Combined Redis-down is `degraded` with HTTP 200, which would still send traffic to a copy that cannot revoke sessions.
- **Make readiness depend on RustFS.** Rejected. The spec keeps file-store unreadiness visible on upload and download.
- **Accept any caller request-id string.** Rejected. The spec assumption limits length and character set.

---

## Decision 8 — Admin audit listing reuses the existing table and pagination contract

**Decision**: `GET /api/v1/admin/clinical-access-audits` is `ADMIN` only. Query filters: `patientId`, `requesterId`, `resource`, `outcome`, `from`, `to`, plus the shared `page` / `pageSize` DTO (default 20, max 100). Results are newest `occurredAt` first and use the standard `{ items, page, pageSize, total }` envelope. The listing returns requester, patient, resource, outcome, and time. It never returns clinical note text. Listing does not write a `ClinicalAccessAudit` row (FR-035a). Non-admin callers receive the existing forbidden refusal.

A daily retention job deletes rows with `occurredAt` older than `CLINICAL_AUDIT_RETENTION_YEARS`.

**Rationale**: FR-035 through FR-037. The table and retention years already exist. Pagination matches every other clinic list.

**Alternatives considered**:

- **Write an audit row for each listing.** Rejected by the 2026-12-26 clarification.
- **Unbounded listing.** Rejected. The spec requires paging.

---

## Decision 9 — Reminder and retention jobs take the existing Redis lock

**Decision**: Use `DistributedLockService`.

| Job | Lock name | TTL |
|---|---|---|
| Follow-up reminder scan | `job:follow-up-reminders` | 4 minutes |
| Clinical-audit retention | `job:clinical-audit-retention` | 10 minutes |

If the lock is held, skip and log `event=job_skipped`. If Redis cannot lock, skip and log `event=job_lock_unavailable`. Do not run unlocked. The unique `DUE_REMINDER` index remains the last defence. The holder releases the lock after the run when it still owns it.

**Rationale**: FR-038 through FR-041. Reminder TTL is shorter than the five-minute cron so a crashed holder cannot block the next tick forever.

**Alternatives considered**:

- **Rely only on the unique reminder index.** Rejected. Every copy would still scan, and retention has no unique-row defence.
- **Run unlocked when Redis is down.** Rejected by FR-040.

---

## Decision 10 — OpenTelemetry exports only when a collector endpoint is set

**Decision**: Add OpenTelemetry in-process. When `OTEL_EXPORTER_OTLP_ENDPOINT` is set, export traces and metrics over OTLP. Instrument HTTP, Prisma, Redis, and S3/RustFS. Put `requestId` on the active span. When the endpoint is unset, skip export; requests, request IDs, and JSON logs still work. This repository does not ship a collector, dashboard, log store, or trace store.

**Rationale**: FR-042 through FR-044. Logs and request IDs land first in the design so traces have a join field even before a collector exists.

**Alternatives considered**:

- **Require a collector for the API to start.** Rejected by FR-043.
- **Ship Grafana, Loki, or Tempo in this repository.** Rejected by FR-044.

---

## Decision 11 — No new user-facing error keys unless validation needs them

**Decision**: Reuse `auth.access_invalid`, `auth.renewal_invalid`, `auth.forbidden`, `storage.upload_mismatch`, `storage` not-found, `docs.unavailable`, and existing pagination validation keys. Audit query validation uses the existing validation envelope. New keys are added in English and Arabic only if a new refusal cannot reuse an existing key.

**Rationale**: FR-045 and constitution V. Generic auth refusals must stay indistinguishable.

**Alternatives considered**:

- **A distinct “account suspended” client message.** Rejected. FR-007 requires the same generic unauthorized result.
