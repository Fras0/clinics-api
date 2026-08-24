# Phase 0 Research: Registration & Sign-In With Renewal Credentials

Feature: `003-jwt-authentication` | Date: 2026-08-24

All NEEDS CLARIFICATION items from Technical Context resolved below. Each decision records rationale and rejected alternatives.

## D1. Credential format & signing library

**Decision**: Both credential types are JSON Web Tokens signed with HS256 via `@nestjs/jwt` (wrapper over `jsonwebtoken`). Access credentials carry claims `{ sub, role, sid, jti, iat, exp }`; renewal credentials carry `{ sub, sid, jti, typ: 'renewal', iat, exp }`. Access and renewal proofs are signed with **two distinct secrets** (`AUTH_JWT_SECRET` for access, `AUTH_JWT_RENEWAL_SECRET` for renewal) so a credential of one type can never be replayed as the other even if a verifier misconfiguration occurs; `typ` is additionally checked at verification time.

**Rationale**: The constitution mandates NestJS; `@nestjs/jwt` is its canonical, maintained signing library with strict-typing-friendly APIs. Signed self-contained proofs satisfy FR-009 (tamper-evident, identity/role/expiry). Distinct secrets follow defense-in-depth practice for mixed-audience tokens.

**Alternatives considered**: RS256/EdDSA asymmetric keys — unnecessary key distribution complexity for a single-service monolith with no third-party verifiers; opaque random strings for access credentials — would force a store lookup on every protected call, contradicting stateless short-lived access design; `jsonwebtoken` directly — bypasses Nest integration without benefit.

## D2. Where outstanding renewal credentials are verified (FR-006)

**Decision**: PostgreSQL table `RenewalCredential` is the authoritative registry. Each issued renewal proof is stored as `sha256(raw token)` digest (unique index) with lineage id, expiry, and status. Renewal-time verification = one indexed lookup by digest. Redis is not used in this feature.

**Rationale**: FR-006 requires a *verifiable record* of outstanding credentials and FR-010 forbids recovering raw values from storage. SHA-256 of a high-entropy signed token is irreversible for practical purposes and collision-safe here; unlike bcrypt it needs no work factor because the input is already unguessable (~200+ bits), keeping lookups O(ms). Constitution II makes PostgreSQL the system of record; a Redis allow-list would introduce dual-write consistency problems with no requirement driving it.

**Alternatives considered**: bcrypt/argon2 digests — wasted CPU per lookup with no security gain over SHA-256 for pre-randomized inputs; Redis-only registry — violates system-of-record principle and loses durability guarantees; storing raw tokens — direct FR-010 violation.

## D3. Rotation & replay mechanics under concurrency

**Decision**: Strict rotation inside a Prisma transaction:

1. Verify presented renewal proof cryptographically (signature + `exp`).
2. Look up its digest. Missing/expired ⇒ generic renewal failure.
3. Consume atomically: `UPDATE RenewalCredential SET status='ROTATED', consumedAt=now(), supersededById=:newId WHERE id=:recordId AND status='ACTIVE'`.
4. If zero rows affected (already ROTATED/REVOKED — including a concurrent-race loser), execute replay path: mark **every** record of the lineage `REVOKED`, log `auth.replay_detected` server-side, return the same generic renewal failure.

No grace window: once rotation commits, any other use of that credential is replay (per Clarifications 2026-08-24). Clients are documented to serialize renewals.

**Rationale**: The conditional single-statement UPDATE is atomic at the database level (constitution II) — exactly one concurrent request can transition ACTIVE→ROTATED; the loser deterministically lands on the replay path, matching the spec's no-grace-window clarification without application-level locks or leader election.

**Alternatives considered**: Grace window re-issuing the same replacement pair within ~30 s — weakens FR-005's mandatory lineage termination and complicates tests; distributed lock via existing `DistributedLockService` — serializes correctly but adds cross-service coupling and latency for a case one conditional UPDATE already settles; last-write-wins multiple rotations — contradicts "exchanged exactly once".

## D4. Generic sign-in failure parity (FR-007 / SC-003)

**Decision**: One private builder produces the single 401 body `{ statusCode:401, message:<localized auth.invalid_credentials>, error:'AUTHENTICATION_ERROR' }` for all three causes (unknown email, wrong password, deactivated/suspended account). Unknown-email attempts still perform a bcrypt comparison against a **constant dummy hash** (cost 12) so wall-clock timing does not reveal whether an email exists. Which cause occurred goes only to structured server logs (FR-011).

**Rationale**: Content parity alone is insufficient — response-time side channels leak account existence; equalizing work by always running one bcrypt comparison closes the cheap channel without measurable user impact. Deactivated accounts must also be indistinguishable (Edge Cases) since "account exists but suspended" is sensitive information.

**Alternatives considered**: Constant-time response padding only — leaves bcrypt-skip channel open; delaying wrong-password responses to match unknown-email (skip compare) — burns budget on the *wrong* path and still leaks via variance; revealing "account suspended" — direct FR-007 violation.

## D5. Registration field set vs. User-domain constraint

**Decision**: Registration collects **email, password, full name, and phone**. FR-002's list (email, full name, password) is treated as the spec-minimum; `phone` is additionally required because the 002 user domain enforces non-null `PatientProfile.phone` (data-model.md: required) and weakening that constraint to admit registration without phone was rejected as a domain regression.

**Rationale**: Keeps relational integrity intact (constitution II) without touching 002's schema or provisioning rules; `UsersService.provisionAccount(role: PATIENT)` is reused as-is. Deviation from FR-002's literal enumeration is additive (more collected data, stricter validation), never conflicting with any acceptance scenario in the 003 spec, and is recorded here for traceability.

**Alternatives considered**: Making `PatientProfile.phone` nullable — erodes an established domain rule from 002 to save one form field; storing empty-string phone — data corruption; blocking on a new micro-spec for phone-less patients — disproportionate for v1 where profiles are minimal anyway.

## D6. Protected surface proving FR-009 enforcement

**Decision**: Add `GET /api/v1/auth/me` — returns the authenticated identity claims (`id`, `email`, `role`, `sessionId`) parsed from a valid access credential. Enforcement is implemented as a globally registered `JwtAuthGuard`: routes marked `@Public()` opt out; every other route requires a valid Bearer access credential (existing health/demo/demo-validation routes get `@Public()`).

**Rationale**: FR-009 demands rejection of expired/tampered credentials "at every protected interaction point"; with zero protected endpoints the requirement is unverifiable. One minimal identity endpoint is the canonical exemplar, exercises the guard end-to-end via Supertest, and is immediately reusable by RBAC (feature 004). Global-guard + explicit-opt-out is the least error-prone default (secure by default).

**Alternatives considered**: Guard applied per-future-controller only — nothing proves enforcement in this feature's tests; test-only protected route — dead code shipping to production; skipping `/me` entirely — defers all guard validation to 004, increasing integration risk there.

## D7. Credential lifetime configuration

**Decision**: New validated env settings: `AUTH_JWT_SECRET` and `AUTH_JWT_RENEWAL_SECRET` (required strings, minimum 32 characters), `AUTH_ACCESS_TTL_SECONDS` (default 900 ≈ 15 min), `AUTH_RENEWAL_TTL_SECONDS` (default 604800 = 7 days). Parsed by the Zod env schema at startup alongside everything else; exposed on the frozen `ApplicationConfiguration` snapshot.

**Rationale**: Spec fixes lifetimes as tunable configuration (Assumptions); aggregating them into the existing startup validation honors FR-001-style fail-fast behavior and keeps secrets out of code. Minimum length 32 blocks trivially guessable deployment secrets.

**Alternatives considered**: String TTLs like `"15m"` — weaker typing, parse errors surface later; single shared secret — see D1; optional secrets with dev fallback defaults — risks production running on a known constant.

## D8. Retention & cleanup of consumed/expired renewal records

**Decision**: No automated purge job in this feature. Records are rejected by status first (`ACTIVE` only consumable), then by `expiresAt`. Rotated records MUST persist until their original `expiresAt` passes (they are the replay tripwire); after expiry they are inert either way. A scheduled cleanup (delete where `expiresAt < now − buffer`) is noted as future operational tooling.

**Rationale**: Deleting consumed records early would silently convert replays into "unknown token" failures, losing mandated lineage revocation (FR-005). Expired-record volume is bounded by 7-day TTL × sign-in rate and indexed for O(1) checks; cleanup is an ops concern, not a correctness one.

**Alternatives considered**: Immediate delete on rotation — breaks replay detection; Redis TTL auto-expiry as primary registry — see D2; cron job in this feature — scope creep with no SC attached.
