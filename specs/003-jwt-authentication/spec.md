# Feature Specification: Registration & Sign-In With Renewal Credentials

**Feature Branch**: `003-jwt-authentication`

**Created**: 2026-08-24

**Status**: Draft

**Input**: Phase 1 / SPEC-011 from PLAN.md: "Implement user registration, credential login, and refresh token rotation with short-lived access tokens and long-lived refresh tokens."

## Clarifications

### Session 2026-08-24

- Q: What password rules must a registration password satisfy to be considered compliant? → A: Minimum 8 characters with no character-class composition requirements.
- Q: When two devices holding the same still-valid renewal credential submit renewal requests at nearly the same moment, how should the losing request be treated? → A: Strictly as replay — once rotation commits, any other use is rejected and the entire session lineage is revoked (no grace window).
- Q: What level of operational recording must the system produce for authentication events such as failed sign-ins and replay detections? → A: Structured application log entries covering sign-in success/failure, renewal, replay detection, and lineage revocation; no dedicated audit store.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Self-service patient registration (Priority: P1)

A visitor can create their own patient account by providing an email address, a password meeting policy requirements, and their full name. On success they hold a usable account; duplicate registrations with an already-registered email are rejected without revealing sensitive information.

**Why this priority**: Registration is the entry door for the largest user population (patients). Without it, no one can obtain credentials for any authenticated capability.

**Independent Test**: Can be fully tested by registering a new patient on an empty system, confirming success feedback, then attempting a duplicate registration and confirming a clear localized rejection.

**Acceptance Scenarios**:

1. **Given** an email address not yet registered, **When** a visitor submits a valid registration (email, compliant password, full name), **Then** a PATIENT account is created and the visitor receives confirmation containing session credentials.
2. **Given** an email address that is already registered, **When** a visitor submits a registration with it, **Then** the attempt is rejected with a localized "account exists" message that does not disclose any existing account details.
3. **Given** a submission with a malformed email, missing name, or too-short password, **When** it is submitted, **Then** every violation is reported as field-level localized validation messages and no account is created.

---

### User Story 2 - Credential sign-in (Priority: P1)

A registered user signs in with email and password and receives a session consisting of a short-lived access credential (~15 minutes) used to call protected capabilities, plus a long-lived renewal credential (~7 days) used to extend the session. Failed sign-ins return an identical generic response whether the email is unknown or the password is wrong.

**Why this priority**: Sign-in converts the account model into daily usability for every role; it is inseparable from registration in delivering MVP value.

**Independent Test**: Can be fully tested by signing in with valid credentials (success + credentials issued), then with an unknown email and a wrong password (indistinguishable generic failure).

**Acceptance Scenarios**:

1. **Given** a registered account with a known password, **When** the user signs in with matching credentials, **Then** they receive an access credential valid ~15 minutes and a renewal credential valid ~7 days.
2. **Given** a sign-in attempt with an unregistered email OR a wrong password, **When** either is submitted, **Then** responses are identical in content and shape — a single generic localized "invalid credentials" message revealing neither which part failed nor whether the account exists.
3. **Given** any sign-in outcome, **When** the requester prefers Arabic, **Then** all messages are returned in Arabic; English is the default otherwise.

---

### User Story 3 - Silent session renewal with rotation (Priority: P2)

While a user remains active, their client exchanges the still-valid renewal credential for fresh session credentials without re-typing the password. Each successful exchange invalidates the presented renewal credential and issues a new pair (rotation). Presenting an already-rotated-away renewal credential MUST fail and MUST terminate its whole session lineage (replay defense).

**Why this priority**: Sessions would otherwise hard-stop every 15 minutes; renewal keeps long clinic workflows uninterrupted. It depends on sign-in existing first.

**Independent Test**: Can be fully tested by signing in, exchanging the renewal credential (new pair received, old one rejected thereafter), then replaying the older renewal credential (whole lineage revoked).

**Acceptance Scenarios**:

1. **Given** an active session with a valid unused renewal credential, **When** the client presents it for renewal, **Then** a fresh access + renewal pair is returned and the presented credential can never be used again.
2. **Given** a renewal credential already consumed by rotation, **When** it is presented again (replay simulation), **Then** the request is rejected AND every credential descending from the same original sign-in becomes unusable.
3. **Given** an expired (>7 days) or tampered renewal credential, **When** it is presented, **Then** renewal is rejected with a localized message directing the user to sign in again.

---

### Edge Cases

- What happens when two registrations for the same new email race concurrently? Exactly one succeeds; the loser receives the duplicate-account rejection.
- What happens when a deactivated account's credentials are presented? Sign-in fails generically; renewal is refused.
- What happens when a sign-in omits fields or sends oversized values? Field-level localized validation rejections; no credential evaluation occurs.
- What happens when the access credential expires mid-session while renewal is still valid? The client renews transparently; the user experiences no interruption.
- How is extra whitespace or letter case in the submitted email treated? Trimmed and matched case-insensitively, consistent with the user domain spec.
- What does a user signed in on two devices experience? Each sign-in forms an independent session lineage; revoking one does not affect the other.
- What happens when two requests present the same still-valid renewal credential concurrently? Once rotation commits for one request, the other is treated as replay — rejected, with the entire lineage revoked (no grace window); clients should serialize renewals.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow public self-registration creating PATIENT accounts only; staff accounts (ADMIN, DOCTOR, RECEPTIONIST) MUST be provisioned through administration/seeding, never self-registration.
- **FR-002**: Registration MUST collect email, full name, and password (minimum 8 characters, no character-class composition requirements), validated at the boundary with field-level localized messages.
- **FR-003**: Successful sign-in MUST issue a paired credential set: access credential (~15 minutes) and renewal credential (~7 days).
- **FR-004**: Renewal MUST follow strict rotation: each successful renewal invalidates the presented renewal credential and issues a replacement pair.
- **FR-005**: Replay of an already-consumed renewal credential MUST fail AND revoke the entire session lineage from the same original sign-in.
- **FR-006**: System MUST retain a verifiable record of outstanding renewal credentials sufficient to reject rotated/expired/revoked ones instantly.
- **FR-007**: Failed sign-ins MUST produce one generic localized "invalid credentials" response identical for unknown-email and wrong-password cases, with no content or timing signals distinguishing them.
- **FR-008**: All authentication outcomes MUST be keyed localized messages in English and Arabic (e.g., equivalents of `auth.user_exists`, `auth.invalid_credentials`), resolved per requester language preference, defaulting to English.
- **FR-009**: Credentials MUST be tamper-evident signed proofs carrying identity, role, and expiry; expired or tampered credentials MUST be rejected at every protected interaction point.
- **FR-010**: Stored renewal-credential records MUST represent the credential irreversibly so the raw value cannot be recovered from storage.
- **FR-011**: System MUST record structured log entries for authentication events — sign-in success/failure, renewal, replay detection, and lineage revocation — sufficient for operational monitoring; no dedicated audit store is required.

### Key Entities *(include if feature involves data)*

- **Registered User**: A user-domain account able to authenticate; referenced by credentials via stable identity.
- **Access Credential**: Short-lived signed proof of an authenticated session (~15 minutes); presented on every protected interaction.
- **Renewal Credential**: Long-lived signed proof (~7 days); exchanged exactly once for a fresh pair; stored only as an irreversible reference enabling instant revocation checks.
- **Session Lineage**: The chain of credential pairs descending from one successful sign-in; the unit of replay-triggered revocation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new patient completes registration in under 2 minutes with at most one correction attempt.
- **SC-002**: At least 95% of sign-ins with correct credentials succeed on the first attempt.
- **SC-003**: Zero information leakage on failed sign-ins — responses for unknown-email vs wrong-password are indistinguishable across 100% of sampled attempts.
- **SC-004**: Session renewal completes invisibly to the user (under 1 second perceived latency).
- **SC-005**: Replayed renewal credentials succeed 0% of the time, and 100% of replay detections terminate the affected session lineage.
- **SC-006**: 100% of authentication messages are available in both English and Arabic.
- **SC-007**: 100% of sign-in attempts, renewals, replay detections, and lineage revocations produce a corresponding structured log entry.

## Assumptions

- Access/renewal lifetimes of ~15 minutes / ~7 days reflect the PLAN.md defaults; exact values are tunable configuration.
- Password policy (minimum 8 characters, no composition rules) follows length-over-complexity guidance; composition rules may be added later without breaking contracts.
- Only PATIENT accounts self-register; all staff accounts arrive via seeding or future admin tooling.
- Multiple simultaneous device sessions per user are permitted; each forms an independent lineage.
- Email verification, password reset, social login, and sign-in rate limiting are out of scope here (rate limiting arrives in Phase 6; verification/reset warrant their own specs).
- Registration immediately returns usable session credentials (no activation step) for v1.
