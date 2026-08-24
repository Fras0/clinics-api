# Phase 1 Data Model: Registration & Sign-In With Renewal Credentials

Feature: `003-jwt-authentication` | Date: 2026-08-24

Prisma/PostgreSQL is the system of record. New models only via a versioned migration (`init_auth_sessions`). Existing `User` model from 002 is referenced, not altered.

## Entities

### User *(existing — unchanged)*

| Field | Type | Rules |
|-------|------|-------|
| `id` | uuid (PK) | stable identity referenced by credentials (`sub` claim) |
| `email` | text | unique, case-insensitively canonicalized at write (002) |
| `passwordHash` | text | bcrypt cost 12; never leaves persistence layer |
| `role` | enum Role | PATIENT for self-registered accounts (FR-001) |
| `status` | enum AccountStatus | SUSPENDED ⇒ sign-in fails generically; renewal refused |

### AuthSession *(new)* — "Session Lineage"

The unit of replay-triggered revocation: one row per successful sign-in or registration; all credential pairs descending from it reference this id.

| Field | Type | Rules |
|-------|------|-------|
| `id` | uuid (PK) | the lineage id (`sid` claim in both credential types) |
| `userId` | uuid (FK → User.id) | owner of the lineage |
| `createdAt` | timestamptz | default now() |

No mutable status on the session itself — lifecycle state lives on renewal records; an effective lineage state is derived from its records.

### RenewalCredential *(new)*

Verifiable record of one issued renewal proof (FR-006). Raw token value is never stored (FR-010).

| Field | Type | Rules |
|-------|------|-------|
| `id` | uuid (PK) | equals the `jti` claim of the issued renewal proof |
| `sessionId` | uuid (FK → AuthSession.id) | lineage membership |
| `userId` | uuid (FK → User.id) | denormalized for direct revocation queries |
| `tokenDigest` | text | `sha256(raw renewal token)`; UNIQUE index — lookup key at renewal time |
| `status` | enum CredentialStatus | `ACTIVE` \| `ROTATED` \| `REVOKED`, default ACTIVE |
| `issuedAt` | timestamptz | default now() |
| `expiresAt` | timestamptz | issuance + AUTH_RENEWAL_TTL_SECONDS; indexed |
| `consumedAt` | timestamptz? | set when status → ROTATED |
| `supersededById` | uuid? (FK → RenewalCredential.id) | replacement record after rotation |

**Indexes**: unique(`tokenDigest`); index(`expiresAt`); index(`sessionId`) for lineage-wide revocation.

## State Transitions

```text
RenewalCredential:  ACTIVE ──successful exchange──▶ ROTATED   (consumedAt, supersededById set)
                    ACTIVE ─┐
                    ROTATED ─┴──replay detection────▶ REVOKED  (whole lineage's records)
Effective lineage:  any record REVOKED ⟹ every protected capability requiring a fresh
                    pair from this lineage fails; existing unexpired ACCESS proofs are
                    left to expire naturally (≤15 min residual exposure, accepted).
```

Rules enforced by code paths (constitution II): transition to ROTATED happens only through the conditional update `WHERE status='ACTIVE'`; replay path revokes via a single `UPDATE ... WHERE sessionId = :sid AND status IN ('ACTIVE','ROTATED')`.

## Embedded Value Objects (not persisted)

### AccessProof claims

| Claim | Type | Rules |
|-------|------|-------|
| `sub` | string (uuid) | must reference an existing user for `/auth/me` identity resolution |
| `role` | enum Role | carried for downstream authorization (004); never trusted over DB for privileged writes later |
| `sid` | string (uuid) | lineage id |
| `jti` | string (uuid) | unique per issued proof |
| `iat` / `exp` | epoch seconds | `exp − iat = AUTH_ACCESS_TTL_SECONDS` (~900 s) |

Signed HS256 with `AUTH_JWT_SECRET`. Verification failures (bad signature, expired, malformed) ⇒ 401 generic localized failure.

### RenewalProof claims

Same shape as AccessProof minus `role`, plus `typ: 'renewal'`; signed with **distinct** secret `AUTH_JWT_RENEWAL_SECRET`. Verification order: signature/expiry first (cheap), then registry digest lookup + status check.

## Validation Rules (boundary DTOs)

| DTO | Field | Rules |
|-----|-------|-------|
| RegisterDto | `email` | valid email; trimmed/lowercased before persistence check |
| RegisterDto | `password` | string, min length 8 (no composition rules — Clarifications) |
| RegisterDto | `fullName` | non-empty after trim |
| RegisterDto | `phone` | non-empty after trim (D5: required by PatientProfile domain rule) |
| LoginDto | `email` | valid email |
| LoginDto | `password` | string, min length 8 (shape-only; wrong values ⇒ generic failure) |
| RenewDto | `renewalToken` | non-empty string |

All violations return field-level localized messages via the global pipe; no account lookup or credential evaluation occurs (Edge Cases). Oversized payloads rejected by body-parser limits already configured.

## Uniqueness & Concurrency

- `User.email` unique (P2002 ⇒ duplicate-account rejection, exactly-one-winner under race).
- `RenewalCredential.tokenDigest` unique — a given renewal proof maps to exactly one record.
- Rotation atomicity: conditional UPDATE inside transaction (see research D3); concurrent loser deterministically takes replay path.
