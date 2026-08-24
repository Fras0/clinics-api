# Quickstart: Validate Registration & Sign-In With Renewal Credentials

Feature: `003-jwt-authentication` | Date: 2026-08-24

End-to-end validation of the auth feature against a real PostgreSQL + Redis stack. Contract details: [contracts/auth-http-api.md](./contracts/auth-http-api.md); entities: [data-model.md](./data-model.md).

## Prerequisites

- Node.js >=24 <25, Docker (for Testcontainers / docker-compose)
- PostgreSQL 16 and Redis 7 reachable via env (`DATABASE_URL`, `REDIS_URL`)
- Dependencies installed: `npm install`

## Environment

Extend `.env` (see `.env.example`) with the new auth settings — startup aborts with an aggregate report if any are missing/short:

```env
AUTH_JWT_SECRET=<32+ char random string>
AUTH_JWT_RENEWAL_SECRET=<32+ char random string, different from above>
# optional; defaults 900 / 604800
AUTH_ACCESS_TTL_SECONDS=900
AUTH_RENEWAL_TTL_SECONDS=604800
```

## Setup

```bash
npm run db:migrate:dev   # applies init_auth_sessions migration
npm run db:seed          # existing seeder (staff/test accounts) — unchanged
npm run start:dev        # boots on :3000; business routes under /api/v1
```

## Validation scenarios

Run from a second terminal. `EN`/`AR` checks exercise FR-008 localization.

### 1. Register a patient → 201 + credentials (US1-1)

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"Sara@Example.com","password":"patient-pass-1","fullName":"Sara Ahmed","phone":"+201234567890"}'
```

Expected: 201; `user.role == "PATIENT"`; non-empty `tokens.accessToken` and `tokens.renewalToken`. Save both.

### 2. Duplicate registration → 409 generic rejection (US1-2)

Repeat the same call. Expected: 409 envelope, `error:"CONFLICT"`, localized message equal to `users.email_taken` text; no account details leaked.

### 3. Field-level validation → 400, no account created (US1-3)

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"not-an-email","password":"short","fullName":""}'
```

Expected: 400, `error:"VALIDATION_ERROR"`, array of localized field messages covering every violation.

### 4. Sign-in success → credential pair (US2-1)

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"sara@example.com","password":"patient-pass-1"}'
```

Expected: 200 with fresh token pair (email matched case-insensitively per user domain).

### 5. Sign-in failures indistinguishable (US2-2 / SC-003)

```bash
# unknown email
curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" -d '{"email":"ghost@example.com","password":"whatever-pass"}'
# wrong password for existing account
curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" -d '{"email":"sara@example.com","password":"wrong-password"}'
```

Expected: byte-identical 401 envelopes (`error:"AUTHENTICATION_ERROR"`, same localized message). Repeat either with `-H "x-custom-lang: ar"` → Arabic text.

### 6. Protected route enforces access credential (FR-009)

```bash
TOKEN=<accessToken from step 4>
curl -s http://localhost:3000/api/v1/auth/me -H "Authorization: Bearer $TOKEN"
```

Expected: 200 `{ "id", "email", "role", "sessionId" }`. With a tampered string or after ~15 min expiry: 401 localized `auth.access_invalid`.

### 7. Silent renewal rotation (US3-1)

```bash
RENEWAL=<renewalToken from step 4>
curl -s -X POST http://localhost:3000/api/v1/auth/renew \
  -H "Content-Type: application/json" -d "{\"renewalToken\":\"$RENEWAL\"}"
```

Expected: 200 new pair; save the NEW renewal token as `$NEW`.

### 8. Replay terminates the lineage (US3-2 / SC-005)

```bash
# replay the ALREADY-CONSUMED original renewal token
curl -s -X POST http://localhost:3000/api/v1/auth/renew \
  -H "Content-Type: application/json" -d "{\"renewalToken\":\"$RENEWAL\"}"
# then try the replacement issued in step 7 — lineage is dead
curl -s -X POST http://localhost:3000/api/v1/auth/renew \
  -H "Content-Type: application/json" -d "{\"renewalToken\":\"$NEW\"}"
```

Expected: BOTH return the identical generic 401 (`auth.renewal_invalid`). The whole lineage is revoked server-side; only a brand-new sign-in works afterwards. Server logs contain one `auth.replay_detected` entry (FR-011).

## Automated gates (must be green before merge)

```bash
npm run typecheck          # strict TS, zero errors
npm run lint               # no new suppressions
npm run test               # unit (incl. i18n parity)
npm run test:integration   # Testcontainers PostgreSQL: full register→login→renew→replay flows
npm run test:e2e           # boot validation unaffected
```
