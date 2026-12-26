# Data Model: Clinic Hardening, Session Security & Multi-Copy Observability

**Feature**: `010-hardening-session-observability` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)

HTTP shapes are in [contracts/](./contracts/). Research decisions are in [research.md](./research.md).

## User.sessionsInvalidBefore (migration)

PostgreSQL remains the source of truth for account status. One new column records the credential cutoff.

| Field | Rule |
|---|---|
| `sessionsInvalidBefore` | `timestamptz`, not null. Existing rows default to epoch so the migration does not sign current users out |
| Trigger | When `User.status` changes, set `sessionsInvalidBefore = now()` |
| Guard / renew | Reject a credential whose `iat` is earlier than this timestamp |
| Status / role | Still loaded live on every protected request and on renew |

Suspension and later reactivation both change `status`, so both bump the cutoff. Credentials issued before reactivation stay unusable even if no request arrived while the account was suspended.

No new account-status values. Status remains `ACTIVE` or `SUSPENDED`.

## Session lineage

Existing `AuthSession` and `RenewalCredential` rows stay the lineage record. `CredentialStatus` already includes `REVOKED`.

| Event | PostgreSQL | Redis |
|---|---|---|
| Sign-out | Mark that session's `ACTIVE` and `ROTATED` renewal rows `REVOKED` | Keep `auth:revoked:{jti}`; add `auth:revoked-session:{sessionId}` with TTL `AUTH_ACCESS_TTL_SECONDS` |
| Suspended user observed | Mark every lineage of that user `REVOKED` | Access tokens also fail the live-status and cutoff checks |
| Replay | Unchanged: whole lineage `REVOKED` | Unchanged |

Sign-out of one session does not touch another session of the same user.

## Redis ephemeral keys

| Key | Value | TTL | Purpose |
|---|---|---|---|
| `auth:revoked:{jti}` | session id | remaining access validity | Existing access-token blocklist |
| `auth:revoked-session:{sessionId}` | `1` | `AUTH_ACCESS_TTL_SECONDS` | Reject earlier access tokens from a signed-out session |
| `lock:job:follow-up-reminders` | holder token | 4 minutes | One reminder scan at a time |
| `lock:job:clinical-audit-retention` | holder token | 10 minutes | One retention pass at a time |

Redis is not the system of record for account status or renewal credentials.

## Treating relationship (query, not a table)

A doctor treats a patient when at least one `Appointment` exists with that `doctorId`, that `patientId`, and `status <> CANCELLED`. Scheduled, in-progress, completed, and no-show appointments count. Cancelled appointments do not.

## Stored file prefix

No new table. Confirm and radiology attach read the first 16 bytes of the existing private object and compare them with the declared JPEG, PNG, or PDF signature.

## ClinicalAccessAudit (existing)

No new columns. Administrator listing reads this table. Retention deletes rows whose `occurredAt` is older than `CLINICAL_AUDIT_RETENTION_YEARS`. Listing does not insert a row.

| Listing field returned | Source |
|---|---|
| `id` | audit id |
| `requesterId`, `requesterRole` | requester |
| `subjectPatientId` | patient, nullable |
| `resource`, `resourceId` | what was requested |
| `outcome` | `GRANTED` or `REFUSED` |
| `occurredAt` | time |

Clinical notes, diagnoses, prescription text, and file bytes are not on this table and are not joined in.

## Request identifier and logs (not stored)

The request identifier lives on the request, the response header, log lines, and optional traces. It is not a PostgreSQL row.

## Health probes (not stored)

Live, ready, and combined health reports are computed at request time from process state and dependency probes.
