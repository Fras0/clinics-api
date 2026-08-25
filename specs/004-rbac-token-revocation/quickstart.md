# Quickstart: RBAC & Immediate Sign-Out Validation

Feature: `004-rbac-token-revocation` | Date: 2026-08-25

Runnable end-to-end scenarios proving US1–US3 and SC-001…SC-007 against a real stack
(PostgreSQL + Redis containers, seeded accounts, booted API). Contract details live in
[contracts/rbac-http-api.md](./contracts/rbac-http-api.md); entity semantics in
[data-model.md](./data-model.md).

## Prerequisites

1. Docker running; infrastructure up (Postgres :5432, Redis :6437):
   ```powershell
   docker compose up -d
   ```
2. Environment configured (`.env`; see `.env.example` — includes `DATABASE_URL`,
   `REDIS_URL`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`).
3. Schema migrated and accounts seeded:
   ```powershell
   npm run db:migrate:dev
   npm run db:seed
   ```
   Seeded non-admin logins: `doctor@clinics.local`, `receptionist@clinics.local`,
   `patient@clinics.local` — default password `SeedTest#2026!`; admin uses
   `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`.
4. API running with migrations applied (`npm run start:dev`). All URLs below assume the
   `/api/v1` global prefix on `http://localhost:3000`.

> Automated equivalent: `npm run test:integration -- auth-rbac-signout` runs the same
> matrix against Testcontainers (real PostgreSQL + real Redis) — no manual steps needed.

## S1 — Deny-by-default authentication (US1, SC-001)

```powershell
# No credential → 401 AUTHENTICATION_ERROR, localized message
curl.exe -i http://localhost:3000/api/v1/auth/me
```

Expected: `401`, envelope `{ "error": "AUTHENTICATION_ERROR", "message": "Your session is invalid or has expired. Please sign in again", ... }`. Repeat with `Authorization: Bearer garbage` → byte-identical envelope (uniform rejection).

## S2 — Role-scoped authorization matrix (US2, SC-002)

Sign in as each role, then call the ADMIN-only probe (`GET /demo/admin-only`,
non-production):

```powershell
$login = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/auth/login `
  -ContentType 'application/json' -Body '{"email":"patient@clinics.local","password":"SeedTest#2026!"}'
$tok = $login.tokens.accessToken

# PATIENT hitting ADMIN-only route → 403 FORBIDDEN, zero side effects
curl.exe -i -H "Authorization: Bearer $tok" http://localhost:3000/api/v1/demo/admin-only

# Arabic locale → localized forbidden message
curl.exe -i -H "Authorization: Bearer $tok" -H "x-custom-lang: ar" http://localhost:3000/api/v1/demo/admin-only
```

Expected:
- PATIENT / DOCTOR / RECEPTIONIST → `403`, `"error": "FORBIDDEN"`, message
  "You do not have permission to perform this action" (Arabic text with `x-custom-lang: ar`).
  Body never names the required role.
- ADMIN → `200 { "ok": true, ... }`.
- Same ADMIN token against unrestricted routes (e.g., `GET /auth/me`) → `200`
  (FR-002 default-open to authenticated roles).

## S3 — Immediate sign-out revocation (US3, FR-005, SC-003)

```powershell
$login = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/auth/login `
  -ContentType 'application/json' -Body '{"email":"doctor@clinics.local","password":"SeedTest#2026!"}'
$tok = $login.tokens.accessToken

curl.exe -i -H "Authorization: Bearer $tok" http://localhost:3000/api/v1/auth/me      # 200
curl.exe -i -X POST -H "Authorization: Bearer $tok" http://localhost:3000/api/v1/auth/signout   # 200 {"signedOut":true}
curl.exe -i -H "Authorization: Bearer $tok" http://localhost:3000/api/v1/auth/me      # 401 — instantly
curl.exe -i -X POST -H "Authorization: Bearer $tok" http://localhost:3000/api/v1/auth/signout   # 401 (double sign-out)
```

Expected: first replay after sign-out is already rejected (well under 1 s); the 401
envelope is identical to every other unauthorized cause; second sign-out attempt gets 401.
Server log shows `event=session_revoked …` then `event=auth_denied reason=revoked …`
(SC-007).

## S4 — Revocation survives service restart (US3 scenario 2, FR-006, SC-004)

1. Sign in, sign out (S3 steps 1–3) but keep `$tok`.
2. Restart ONLY the API process (Ctrl+C `start:dev`, `npm run start:dev` again). Leave the
   Redis container running.
3. Replay within the access-token validity window:

```powershell
curl.exe -i -H "Authorization: Bearer $tok" http://localhost:3000/api/v1/auth/me   # still 401
```

Expected: `401` — the blocklist entry outlives the service restart until natural expiry;
after expiry the entry may purge while rejection continues via expiry alone.

## S5 — Fail-closed registry (Edge Case, never degrade to allow)

```powershell
docker stop clinics-rd
curl.exe -i -H "Authorization: Bearer <freshValidToken>" http://localhost:3000/api/v1/auth/me
docker start clinics-rd
```

Expected during outage: `401` uniform envelope for ANY credential (valid included) plus
server log `reason=revocation_check_unavailable` — denial never degrades to allow. After
restart, valid traffic recovers without API restart.

## Pass criteria

All five scenarios behave exactly as stated → SC-001…SC-007 observable end-to-end.
Any deviation is a defect against spec.md acceptance scenarios, not a quickstart bug.
