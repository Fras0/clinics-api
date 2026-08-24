# Contract: Seed CLI

Feature: `002-user-domain-seeding`

## Invocation

```bash
npm run db:seed          # runs tsx prisma/seed.ts with .env loaded
```

## Environment inputs (validated via extended Zod env schema)

| Variable | Required | Rules |
|---|---|---|
| `DATABASE_URL` | yes | existing |
| `NODE_ENV` | yes | existing (`production` suppresses test accounts) |
| `SEED_ADMIN_EMAIL` | yes | valid email; canonicalized to lowercase |
| `SEED_ADMIN_PASSWORD` | yes | ≥ 8 chars (FR-006) |
| `SEED_TEST_ACCOUNTS_PASSWORD` | no | defaults to a non-production-only fixed fixture value; ignored when `NODE_ENV=production` |

## Behavior

1. Fail fast BEFORE any DB write if admin config is missing/invalid — loud actionable error (spec Edge Case), exit code 1.
2. In ONE transaction (research D5):
   - Upsert-by-email semantics for the initial ADMIN: insert only if absent; NEVER mutate an existing row (FR-009 idempotency).
   - If `NODE_ENV != production`: ensure test accounts exist (one DOCTOR, one RECEPTIONIST, one PATIENT) using the same insert-if-absent rule.
   - Production: create ONLY the administrator (FR-010).

## Exit codes & stdout summary

| Code | Meaning |
|---|---|
| 0 | Success (created and/or already-present rows reported) |
| 1 | Configuration error (missing/invalid seed env) |
| 2 | Database failure (connection/migration missing) — transaction rolled back |

Stdout emits one summary line per account: `<email> <role> created|exists`, then `Seed complete: N created, M existing`.
