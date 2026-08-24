# Data Model: User Domain & Seed Engine

Feature: `002-user-domain-seeding` | Source of truth: `prisma/schema.prisma` via migration `init_users_and_roles`

## Entities

### Enum: Role (fixed, exhaustive)
| Value | Meaning |
|---|---|
| `ADMIN` | Clinic administrator |
| `DOCTOR` | Medical doctor |
| `RECEPTIONIST` | Front-desk staff |
| `PATIENT` | Patient self-service account |

Any other value MUST be rejected at the boundary (FR-002). Adding values requires a new specification.

### Enum: AccountStatus
| Value | Meaning |
|---|---|
| `ACTIVE` | Default; fully usable |
| `SUSPENDED` | Unusable: password verification fails; rejected at every access point (FR-014) |

Transitions: `ACTIVE → SUSPENDED` and `SUSPENDED → ACTIVE` exist in the model but NO runtime operation changes status in this feature (state set only by fixtures/tests; future admin spec owns transitions).

### User
| Field | Type | Rules |
|---|---|---|
| `id` | UUID | PK, generated |
| `email` | text | UNIQUE, stored lowercase (canonicalized at boundary); case-insensitive uniqueness (FR-003) |
| `passwordHash` | text | bcrypt hash, cost 12; never logged/displayed (FR-004); NULL never allowed |
| `role` | Role | exactly one (FR-001) |
| `status` | AccountStatus | default `ACTIVE` |
| `createdAt` / `updatedAt` | timestamps | managed |

Indexes/constraints: `UNIQUE(email)`.

### PatientProfile (optional side of User)
| Field | Type | Rules |
|---|---|---|
| `userId` | UUID | PK + FK → User, CASCADE delete |
| `fullName` | text | required, non-empty after trim |
| `phone` | text | required |

Present iff `role = PATIENT` (created same transaction as user).

### DoctorProfile (optional side of User)
| Field | Type | Rules |
|---|---|---|
| `userId` | UUID | PK + FK → User, CASCADE delete |
| `fullName` | text | required |
| `specialty` | text | required |

Present iff `role = DOCTOR`.

ADMIN and RECEPTIONIST users have NO profile row (valid without one — spec Edge Cases).

## Validation rules (requirement traceability)

| Requirement | Enforcement point |
|---|---|
| FR-002 role ∈ fixed set | Zod/provisioning input validation + DB enum |
| FR-003 lowercase-canonical unique email | boundary canonicalization + UNIQUE(email) |
| FR-004 irreversible storage, unique salts | PasswordHashService (bcryptjs cost 12); plaintext never persisted/logged |
| FR-006 password ≥ 8 chars | provisioning input validation (creation path; change-path arrives with later specs) |
| FR-007 role-appropriate profile | UsersService provisioning transaction |
| FR-014 SUSPENDED unusable | verification checks status before/after hash compare |

## Seeder-produced state (per environment)

- Every environment: exactly 1 `ADMIN` — `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` from deployment config (never hard-coded).
- Non-production additionally: predefined test accounts (one per remaining role), flagged as test data.
- Re-runs: zero duplicates, zero mutations of existing rows (FR-009); whole run is one transaction.
