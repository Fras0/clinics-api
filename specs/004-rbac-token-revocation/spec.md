# Feature Specification: Role-Based Access Control & Immediate Session Revocation

**Feature Branch**: `004-rbac-token-revocation`

**Created**: 2026-08-24

**Status**: Draft

**Input**: Phase 1 / SPEC-012 from PLAN.md: "Enforce role authorizations per endpoint and provide instant logout by blocklisting active tokens until expiration."

## Clarifications

### Session 2026-08-25

- Q: When a request is denied for a security reason (missing, expired, or revoked credential, or insufficient role) or a session is signed out, how should those security events be recorded? → A: Structured security-event log entries only — searchable via log aggregation, no dedicated audit storage in this phase.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Protected access by default (Priority: P1)

Every capability in the system is closed by default: only requests presenting a valid, unexpired, non-revoked session credential reach business logic. Requests without credentials, with expired ones, or with revoked ones receive a uniform localized unauthorized rejection.

**Why this priority**: Access control is the security backbone for every later phase (appointments, medical records). Nothing patient-sensitive may be reachable without it.

**Independent Test**: Can be fully tested by calling protected capabilities with no credential, an expired credential, a tampered credential, and a valid one — confirming only the last succeeds.

**Acceptance Scenarios**:

1. **Given** a request to a protected capability with no session credential, **When** it is processed, **Then** it is rejected with a localized unauthorized message and no business data is returned.
2. **Given** an expired or tampered session credential, **When** it is presented to any protected capability, **Then** the request is rejected identically to a missing credential.
3. **Given** a designated public capability (e.g., sign-in, registration), **When** it is called without a credential, **Then** it functions normally without authentication.

---

### User Story 2 - Role-scoped authorization (Priority: P1)

Each protected capability declares which roles may perform it. An authenticated user whose role is not among the declared roles receives a forbidden rejection regardless of valid credentials — for example, a PATIENT attempting any administrative operation.

**Why this priority**: Authentication alone cannot protect patients; role boundaries keep clinical and administrative operations separated per business policy.

**Independent Test**: Can be fully tested by signing in as each of the four roles and attempting operations restricted to other roles — all cross-role attempts fail with forbidden rejections while permitted roles succeed.

**Acceptance Scenarios**:

1. **Given** a capability restricted to ADMIN, **When** an authenticated PATIENT attempts it, **Then** the attempt is rejected with a localized forbidden message and zero side effects occur.
2. **Given** a capability with no explicit role restriction, **When** ANY authenticated user (including PATIENT) attempts it, **Then** the attempt proceeds normally.
3. **Given** a DOCTOR attempting a doctor-restricted capability, **When** the request arrives, **Then** it succeeds exactly as it would for ADMIN if ADMIN is also permitted.

---

### User Story 3 - Explicit sign-out with immediate revocation (Priority: P2)

An authenticated user signs out; their current session credential becomes unusable instantly — even though it has not yet expired — and stays unusable until its original expiry passes. Revocations remain enforced across service restarts until natural expiry.

**Why this priority**: On shared clinic workstations, logout must mean something immediately. It builds directly on issued credentials from the authentication spec.

**Independent Test**: Can be fully tested by signing in, signing out, then reusing the same credential repeatedly until its natural expiry — every reuse after sign-out is rejected, including after a service restart.

**Acceptance Scenarios**:

1. **Given** an authenticated session, **When** the user signs out, **Then** the presented credential is revoked immediately (effective within 1 second) and further use is rejected as unauthorized.
2. **Given** a revoked credential still within its original validity window, **When** it is presented to any protected capability, **Then** rejection persists — including after service restarts.
3. **Given** a sign-out attempt presenting an already-invalid, expired, or revoked credential, **When** it is processed, **Then** it is rejected with the standard unauthorized response (sign-out requires valid credentials).

---

### Edge Cases

- What happens when the same credential is used concurrently with a sign-out in flight? No request carrying that credential completes successfully after the sign-out takes effect.
- What happens when a revoked credential's original expiry passes? Its revocation entry may be discarded; presentation remains rejected because expiry alone suffices.
- What happens when a user attempts sign-out twice? The second attempt receives the standard unauthorized rejection.
- Which rejection wins when a credential is both revoked and role-mismatched? Unauthorized (revocation/authentication) takes precedence over forbidden (role) evaluation.
- What happens when a role restriction references a role outside the fixed four-role set? Configuration is rejected at startup/deployment time rather than silently failing open.
- How are revocation checks affected under heavy load? Every protected request is checked; denial behavior never degrades to allow.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: All capabilities MUST be denied by default; only explicitly designated public capabilities are reachable without a session credential.
- **FR-002**: Each protected capability MUST declare its required roles via declarative role metadata; capabilities without explicit restrictions are available to ALL authenticated roles.
- **FR-003**: Authorization evaluation MUST compare the authenticated identity's role against declared required roles and reject mismatches with a localized forbidden response, causing zero side effects.
- **FR-004**: Every protected request MUST be checked against the revocation registry before being honored; revoked credentials MUST be rejected as unauthorized.
- **FR-005**: Sign-out MUST revoke the presented access credential within 1 second of the sign-out completing.
- **FR-006**: Revocation entries MUST persist in a durable store and MUST remain enforced across service restarts until the credential's original expiry elapses.
- **FR-007**: Revocation state MUST be keyed to a unique credential identifier (not guessable from credential contents alone), preventing collateral revocation of unrelated sessions.
- **FR-008**: Role restriction metadata referencing undefined roles MUST fail fast at deployment/startup rather than permitting access.
- **FR-009**: Unauthorized and forbidden rejections MUST use distinct, localized, keyed messages in English and Arabic, resolved per requester language preference.
- **FR-010**: Authorization failures MUST NOT disclose whether a resource exists (uniform forbidden response for role mismatches).
- **FR-011**: Access denials (missing, expired, revoked, or role-mismatched credentials) and completed sign-out revocations MUST be emitted as structured security-event log entries, searchable via log aggregation; dedicated audit storage is not required in this phase.

### Key Entities *(include if feature involves data)*

- **Role Restriction Rule**: Declarative statement attached to a capability listing the business roles allowed to invoke it.
- **Revocation Record**: Registry entry binding a unique credential identifier to the credential's original expiry; the source of truth for immediate sign-out enforcement.
- **Authenticated Request Context**: Identity, role, and credential identifier carried by every authorized request, consumed by authorization checks.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of attempts to reach protected capabilities without valid, unrevoked credentials are rejected.
- **SC-002**: Cross-role access attempts succeed 0% of the time across all four roles; permitted-role invocations maintain normal success rates.
- **SC-003**: After sign-out, 0% of 1,000 sampled replays of the revoked credential succeed at any point before natural expiry.
- **SC-004**: Revocations remain fully enforced after a service restart — 100% of pending revocation records survive.
- **SC-005**: Authorization decisions add no perceptible delay (under 100 milliseconds added per request).
- **SC-006**: 100% of unauthorized/forbidden messages are available in both English and Arabic.
- **SC-007**: 100% of access denials and completed sign-out revocations produce a searchable security-event log entry containing the credential identifier, denial reason (or sign-out event), and timestamp.

## Assumptions

- Roles are the fixed four from the user domain spec (ADMIN, DOCTOR, RECEPTIONIST, PATIENT); dynamic/database-managed permissions are out of scope.
- Sign-out ends the renewal lineage of the presenting session: the presented access credential is revoked, earlier access credentials from that session are refused, and the session's renewal credential cannot mint a new pair. Other independent sessions of the same account stay signed in.
- Publicly accessible capabilities in this phase are limited to registration/sign-in/renewal plus infrastructure probes (e.g., health check).
- Revocation checking applies to access credentials; renewal-credential revocation is governed by the authentication spec's rotation rules.
- Performance budget assumes revocation lookups served from a fast in-memory registry rather than the primary database.
- Security events are captured as structured log entries only; dedicated queryable audit storage and retention rules are out of scope for this phase.
