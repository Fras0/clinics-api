# Quickstart: Phase 0 — Foundation & Infrastructure

**Branch**: `001-foundation-infrastructure` | **Spec**: [spec.md](./spec.md) | **Contracts**: [health](../contracts/health.md) · [errors](../contracts/errors.md)

Runnable validation scenarios proving the foundation works end-to-end. Implementation detail lives in `tasks.md` and the implementation phase.

## Prerequisites

- **Node.js 24 LTS** (`node -v` ≥ 24)
- **Docker** (running — used for disposable PostgreSQL/Redis and Testcontainers)
- npm (bundled with Node)

## 1. Environment setup

```bash
npm ci

cp .env.example .env        # then fill in real values:
# NODE_ENV=development
# PORT=3000
# DATABASE_URL=postgresql://postgres:postgres@localhost:5432/clinics
# REDIS_URL=redis://localhost:6437
```

Start backing stores (disposable, local):

```bash
docker run -d --name clinics-pg  -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16
docker run -d --name clinics-rd  -p 6437:6379 redis:7
```

## 2. Apply migrations (explicit command only — the app never migrates itself)

```bash
npx prisma migrate deploy
```

Expected: full migration set applies to the empty database. Run it again immediately:

```bash
npx prisma migrate deploy
```

Expected second run: no errors, **no changes** (idempotent — FR-008 / SC-008).

## 3. Start and verify health

```bash
npm run start:dev
```

### Scenario A — healthy (US1-2)

```bash
curl -s http://localhost:3000/health
```

Expected:

```json
{"status":"healthy","components":{"database":"up","cacheLockStore":"up"}}
```

HTTP 200.

### Scenario B — degraded (US1-5): stop only Redis

```bash
docker stop clinics-rd
sleep 6 && curl -s http://localhost:3000/health
```

Expected HTTP 200 with `"status":"degraded"` and `"cacheLockStore":"down"`, `"database":"up"`.

### Scenario C — unhealthy (US1-3): also stop PostgreSQL

```bash
docker stop clinics-pg
curl -s http://localhost:3000/health
```

Expected HTTP **503** with `"status":"unhealthy"`, `"database":"down"`. The endpoint must still respond promptly (never hang; bounded probe timeouts).

Restart both containers before continuing (`docker start clinics-pg clinics-rd`) — subsequent requests succeed again without restarting the service (FR-009).

### Scenario D — fail-fast misconfiguration (US1-1 / SC-001)

Break `.env` (e.g., comment out `DATABASE_URL` AND set `PORT=not-a-number`) and restart:

```bash
PORT=not-a-number npm run start:dev
```

Expected: startup aborts within seconds; **one** report names *every* offending setting (`DATABASE_URL` missing, `PORT` invalid) — not just the first.

## 4. Verify bilingual error envelope (Story 3 / SC-005)

With the service running against a route that validates input (any Phase 0 test/demo endpoint or contract test), send an invalid payload in both languages:

```bash
curl -s -X POST http://localhost:3000/api/v1/<demo-route> \
  -H 'Accept-Language: en' -H 'Content-Type: application/json' -d '{"invalid": true}'
curl -s -X POST http://localhost:3000/api/v1/<demo-route> \
  -H 'Accept-Language: ar' -H 'Content-Type: application/json' -d '{"invalid": true}'
curl -s http://localhost:3000/api/v1/no-such-route
```

Expected for all three: the uniform envelope `{statusCode, message, error, timestamp, path}`; Arabic request yields fully Arabic messages; English/default yields English; unknown route yields the same envelope with a localized generic message; no stack traces anywhere.

> In Phase 0 there are no business endpoints; these scenarios are exercised primarily by the automated suites below, which mount representative validating routes.

## 5. Automated verification (constitution: tests-first, real stores, no engine mocks)

```bash
npm run lint
npm run typecheck          # tsc --noEmit — strict mode gate
npm test                   # unit tests
npm run test:integration   # Supertest + Testcontainers (real PostgreSQL & Redis)
npm run test:e2e           # full-app scenarios incl. broken-config startup abort
```

Key assertions covered by suites:

| Suite proves | Spec reference |
|---|---|
| Config abort lists all offenders in one pass | SC-001 |
| Fresh checkout → healthy service via documented commands | SC-002 |
| Health p95 < 500 ms; degraded/unhealthy within 5 s of outage | SC-003 |
| 10+ lock contenders ⇒ exactly 1 winner, others explicit immediate failure | SC-004 / US4-3 |
| Lock auto-expiry after crashed holder; foreign release fails | US4-4 / US4-5 |
| Cache TTL expiry → absent read; atomic increment exactness | US4-1 / US4-2 |
| Envelope on 100% of error scenarios; en/ar zero untranslated fragments | SC-005 |
| en/ar catalog key parity | FR-017 |
| Migration double-run idempotency | SC-008 |
| Graceful shutdown releases connections cleanly | US1-4 |

Full suite completes in under 10 minutes in a CI-like environment (SC-006).

## 6. Graceful shutdown check (US1-4)

```bash
# while service runs with a few in-flight health requests:
kill -TERM <pid>
```

Expected: in-flight requests complete within the bounded drain window; process exits without connection-release errors in shutdown logs.
