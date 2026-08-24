# Feature Specification: User Domain & Seed Engine

**Feature Branch**: `002-user-domain-seeding`

**Created**: 2026-08-24

**Status**: Draft

**Input**: Phase 1 / SPEC-010 from PLAN.md: "Define the user models, roles, and seeding scripts supporting four roles (ADMIN, DOCTOR, RECEPTIONIST, PATIENT), secure password handling, and a repeatable database seeder."

## Clarifications

### Session 2026-08-24

- Q: Besides initial environment seeding, how are staff accounts (ADMIN, DOCTOR, RECEPTIONIST) created during this phase? → A: Seed-only provisioning in this phase; account management arrives in a later spec.
- Q: Should user accounts support lifecycle states beyond active in this phase? → A: Two states — ACTIVE and SUSPENDED; suspended accounts cannot verify credentials and are rejected at any access point.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Provision role-scoped user accounts (Priority: P1)

Every person interacting with the clinic system (administrators, doctors, receptionists, patients) is represented by exactly one user account. Each account carries exactly one role from a fixed set of four business roles: ADMIN, DOCTOR, RECEPTIONIST, PATIENT. The role determines what the account may do in later phases. Accounts also carry a role-appropriate profile record (patients: personal/contact details; doctors: professional details such as specialty).

**Why this priority**: Every subsequent capability (authentication, appointments, medical records) depends on users existing with well-defined roles. Without this, nothing else in Phase 1 or beyond can be built.

**Independent Test**: Can be fully tested by creating accounts of each role on an empty system and verifying each account exists once, holds exactly its assigned role, and rejects any other role value.

**Acceptance Scenarios**:

1. **Given** an empty user registry, **When** an account is provisioned through this phase's provisioning path (see Clarifications) with email, password, full name, and role DOCTOR, **Then** the account is stored with role DOCTOR and a linked doctor profile.
2. **Given** an operator creating an account, **When** they specify a role value outside the four supported roles, **Then** the creation is rejected with a clear, localized error message.
3. **Given** two account creation attempts using the same email address differing only in letter case (e.g., `Jane@Example.com` vs `jane@example.com`), **When** both are submitted, **Then** exactly one succeeds and the other is rejected as a duplicate identifier.

---

### User Story 2 - Store passwords irreversibly (Priority: P1)

Account passwords must never be stored in a readable or recoverable form. The system stores only a salted, one-way cryptographic hash of each password, using current industry-standard cost parameters. Sign-in verification compares a presented password against the stored hash without ever exposing the hash material.

**Why this priority**: Patient safety and privacy regulations demand that a leaked credential store cannot reveal usable passwords. This is a non-negotiable trust foundation.

**Independent Test**: Can be fully tested by inspecting stored credential records after creating accounts (no plaintext recoverable), then verifying that correct passwords verify successfully and incorrect ones fail.

**Acceptance Scenarios**:

1. **Given** an account was created with a known password, **When** the stored record for that account is inspected directly, **Then** no readable version of the password exists — only its irreversible hashed form.
2. **Given** an account with a known password, **When** the correct password is checked against the stored record, **Then** verification succeeds; when any incorrect password is checked, verification fails.
3. **Given** two accounts using the identical password, **When** their stored records are compared, **Then** the stored hashes differ (unique per-account salting).

---

### User Story 3 - Repeatable environment seeding (Priority: P2)

Deploying a fresh environment requires a repeatable seeding process that creates an initial administrator account (using credentials supplied through deployment configuration, never hard-coded) plus a predefined set of test accounts. Re-running the seed process must be safe: it never duplicates accounts or overwrites changed data.

**Why this priority**: Operators need a reliable way to get a working system on day one, but the seed process itself is tooling — valuable, yet dependent on Story 1's account model.

**Independent Test**: Can be fully tested by running the seed twice against an empty environment and confirming an identical end state (one initial administrator, expected test accounts, zero duplicates).

**Acceptance Scenarios**:

1. **Given** a freshly initialized empty environment, **When** the seed process runs once, **Then** exactly one initial administrator account exists, identified by the email from deployment configuration.
2. **Given** a seeded environment, **When** the seed process runs a second time, **Then** no duplicate accounts are created and no existing account data is lost.
3. **Given** a production-designated environment, **When** the seed process runs, **Then** only the initial administrator is created — no test accounts exist.

---

### Edge Cases

- What happens when an account is created concurrently (two simultaneous requests) with the same email? Exactly one creation succeeds; the other receives a duplicate-identifier rejection.
- What happens when a password at the exact minimum length boundary is supplied? It is accepted; anything shorter is rejected with a localized message stating the minimum requirement.
- What happens when the seed process runs against a partially populated database (e.g., some accounts already created manually)? Seeding fills only what is missing and leaves pre-existing accounts untouched.
- What happens when deployment configuration lacks administrator credentials? The seed process fails loudly with an actionable configuration error rather than silently creating a weak default.
- How does the system handle profile data for a role that has no profile concept (e.g., ADMIN)? The account is valid without a specialized profile record.
- What happens when a SUSPENDED account's password is verified or its credentials are used? Verification fails and the account is unusable everywhere; once authentication exists, this surfaces as a generic localized "account unavailable" rejection (per FR-014).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST maintain user accounts where each account holds exactly one role from the fixed set {ADMIN, DOCTOR, RECEPTIONIST, PATIENT}.
- **FR-002**: System MUST reject account creation attempts specifying any role outside the fixed set, with a localized validation message.
- **FR-003**: System MUST enforce a globally unique sign-in identifier (email address), compared case-insensitively.
- **FR-004**: System MUST store passwords exclusively as uniquely salted one-way hashes using current industry-standard cost parameters; plaintext passwords MUST NOT be storable, loggable, or displayable.
- **FR-005**: System MUST verify a presented password against the stored hash without disclosing hash material or password hints.
- **FR-006**: System MUST enforce a minimum password length of 8 characters at account creation and password changes (documented default).
- **FR-007**: System MUST create a role-appropriate profile record for patient accounts (personal/contact details) and doctor accounts (professional details including specialty); admin and receptionist accounts require no specialized profile.
- **FR-008**: System MUST provide a repeatable seed process that creates an initial administrator whose credentials come exclusively from deployment configuration.
- **FR-009**: Seed process MUST be idempotent: repeated runs MUST NOT create duplicates or overwrite existing account data.
- **FR-010**: Seeded test accounts MUST be creatable only in non-production environments.
- **FR-011**: All user-facing rejection messages in this domain MUST be delivered as localized messages available in English and Arabic, resolved per requester language preference.
- **FR-012**: Account records MUST persist all changes through governed, reviewable schema migrations preserving relational integrity (per Constitution principle II).
- **FR-013**: During this phase, user accounts MUST be creatable exclusively through the seed process; no runtime account-creation or account-management capability is provided (deferred to a later spec).
- **FR-014**: Account status MUST be limited to two states, ACTIVE and SUSPENDED; a SUSPENDED account MUST fail password verification and MUST be treated as unusable at every access point (enforcement exercised from the authentication spec onward).

### Key Entities *(include if feature involves data)*

- **User**: A person recognized by the system; identified by a unique case-insensitive email; holds exactly one Role; holds an irreversible password credential; status is ACTIVE or SUSPENDED.
- **Role**: Fixed enumeration of business roles — ADMIN, DOCTOR, RECEPTIONIST, PATIENT — governing future authorization decisions.
- **PatientProfile**: Personal and contact details belonging to a patient user (full name, phone).
- **DoctorProfile**: Professional details belonging to a doctor user (full name, specialty).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An operator can provision a correctly-role-scoped account in under 2 minutes.
- **SC-002**: 100% of stored credentials are irreversible hashes — a direct inspection of the credential store reveals zero readable passwords.
- **SC-003**: Seeding an empty environment completes in under 30 seconds, and a second consecutive run produces an identical account inventory (zero duplicates).
- **SC-004**: 100% of domain rejection messages are available in both English and Arabic.

## Assumptions

- Email address is the sole sign-in identifier for v1 (no username or phone-number sign-in).
- The four roles are exhaustive; adding roles later requires a new specification.
- Minimum password length of 8 characters reflects a documented default; stricter policies can be layered later.
- Administrator seed credentials are supplied via secure deployment configuration; the system never embeds defaults.
- Profile richness is intentionally minimal at this stage (no avatars, documents, or contact verification — later phases expand profiles).
- This feature explicitly excludes authentication endpoints, token issuance, permissions enforcement, and any runtime account-management capability — all account provisioning in this phase is seed-only (see Clarifications); sibling Phase 1 specs cover authentication and access control.
