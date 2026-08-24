# Quickstart: Validate User Domain & Seed Engine

Feature: `002-user-domain-seeding` | References: [data-model.md](./data-model.md), [contracts](./contracts/), [plan.md](./plan.md)

## Prerequisites

- Node.js >=24 <25, Docker Desktop (for PostgreSQL 16 via Testcontainers/compose)
- Repository dependencies installed (`npm ci`)
- `.env` present (copy `.env.example`)

## Setup

```bash
cp .env.example .env
docker compose up -d postgres redis     # local infrastructure
npm run db:migrate:dev                  # applies all migrations incl. init_users_and_roles
```

Add seed configuration to `.env`:

```bash
SEED_ADMIN_EMAIL=admin@clinics.local
SEED_ADMIN_PASSWORD=ChangeMe_2026!
```

## Run & verify

### 1. Seed an empty database

```bash
npm run db:seed
```

Expected: exit code 0; summary lines show the ADMIN as `created` (plus 3 test accounts because `NODE_ENV=development`), ending with `Seed complete: 4 created, 0 existing`.

Verify state:

```bash
docker compose exec postgres psql -U postgres -d clinics \
  -c "SELECT email, role, status FROM \"User\" ORDER BY email;"
```

Expected: 4 rows — lowercase admin email with role `ADMIN`; DOCTOR, RECEPTIONIST, PATIENT test accounts; every row `ACTIVE`.

### 2. Idempotent re-run (SC-003, FR-009)

```bash
npm run db:seed    # second run
```

Expected: exit code 0; every line reads `exists`; final count `0 created, 4 existing`; the SELECT above returns the identical 4 rows.

### 3. Loud configuration failure

Remove `SEED_ADMIN_EMAIL` from `.env`, then `npm run db:seed`.

Expected: exit code 1 with an actionable message BEFORE any database write; row count unchanged.

### 4. Case-insensitive uniqueness (FR-003)

Provisioning attempts that differ only by letter case from a stored email are rejected with `users.email_taken` — exercised automatically by the integration suite below.

### 5. Test suites (TDD gates — Constitution IV)

```bash
npm run typecheck            # strict TS gate
npm run lint                 # lint gate
npm run test                 # unit: hash irreversibility/salting/policy, provisioning rules, i18n parity
npm run test:integration     # Testcontainers: real seeder run twice on real PostgreSQL, P2002 race mapping,
                             #   SUSPENDED-account verification failure (FR-014), production-mode skip of test accounts
```

All green = feature acceptance criteria satisfied at the module level (no HTTP surface exists to exercise end-to-end in this feature by design).
