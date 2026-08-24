# Contract: Internal Services (UsersModule)

Feature: `002-user-domain-seeding` | No HTTP surface exists in this feature — these are the in-process contracts later specs (auth, admin) will consume.

## PasswordHashService (`src/modules/users/password-hash.service.ts`)

```ts
hash(plaintext: string): Promise<string>
// bcrypt, cost 12, per-call random salt.
// Throws: PasswordPolicyError when plaintext.length < 8 (FR-006).

verify(plaintext: string, hash: string): Promise<boolean>
// Constant-schedule-safe comparison inside the library; returns false for
// malformed/foreign hashes instead of throwing. Never logs inputs.
```

Invariants: output is never reversible; two identical plaintexts yield different hashes; `passwordHash` values are excluded from any serialization/logging helper.

## UsersService (`src/modules/users/users.service.ts`)

```ts
provisionAccount(input: ProvisionAccountInput): Promise<ProvisionedAccount>
// input : { email: string; password: string; role: Role;
//           profile?: { fullName: string; phone?: string; specialty?: string } }
// behavior:
//   - validates role ∈ {ADMIN, DOCTOR, RECEPTIONIST, PATIENT}      → else RoleInvalidError
//   - enforces password policy (≥ 8 chars)                          → else PasswordPolicyError
//   - canonicalizes email to lowercase
//   - PATIENT → creates PatientProfile(fullName, phone)
//     DOCTOR   → creates DoctorProfile(fullName, specialty)
//     ADMIN / RECEPTIONIST → no profile row
//   - single transaction: user + optional profile
// throws:
//   EmailTakenError        ← Prisma P2002 mapped (race-safe, FR-003)

requireActiveForVerification(account: { status: AccountStatus }): void
// SUSPENDED → AccountSuspendedError (FR-014); used by verification paths from
// the authentication spec onward.
```

## Domain errors → i18n keys

| Error class | i18n key |
|---|---|
| `EmailTakenError` | `users.email_taken` |
| `RoleInvalidError` | `users.role_invalid` |
| `PasswordPolicyError` | `users.password_too_short` |
| `AccountSuspendedError` | `users.account_suspended` |

All messages resolve through nestjs-i18n in EN and AR (Constitution V).
