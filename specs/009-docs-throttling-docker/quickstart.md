# Quickstart: Validating API Catalog, Request Limits & Production Deployment

**Feature**: `009-docs-throttling-docker` | **Branch**: `009-docs-throttling-docker`

How to prove this feature works. Request shapes live in [contracts/](./contracts/). Redis keys and env defaults live in [data-model.md](./data-model.md).

## Prerequisites

- Node.js 24 (`>=24.0.0 <25.0.0`) and npm
- Docker running. Testcontainers starts Postgres, Redis, and RustFS. The production smoke uses Compose
- `npm ci` already done

New optional environment variables are listed in [data-model.md](./data-model.md). Defaults match the spec.

## Setup

```bash
npm ci
npx prisma generate
```

## Automated proof

Unit project, red first for the pure files:

```bash
npm test -- --testPathPattern=rate-limit|client-address
```

Integration project, against real stores:

```bash
npm run test:integration -- --testPathPattern=api-docs|rate-limit
```

`npm test` and `npm run test:integration` remain the full gates. `test/unit/i18n-parity.spec.ts` fails if a new key is missing in either language. Ordinary integration suites keep `RATE_LIMIT_ENABLED=false`.

## What the suites must show

### Catalog

With docs enabled, `GET /api/docs` returns the UI and `GET /api/docs-json` lists `/health` and live `/api/v1` operations. Protected operations declare bearer security. The path+method set matches the registered Nest routes.

Trying `GET /api/v1/auth/me` from the catalog contract without a credential returns `401`. With a valid credential it returns the current session. The catalog itself contains no secrets.

With `API_DOCS_ENABLED=false`, `/api/docs` and `/api/docs-json` return `404` and `docs.unavailable`. `GET /health` still works.

### Request limits

Enable limiting and set low maxima in the rate-limit suite.

- The Nth clinic request succeeds and the next returns `429`, `RATE_LIMITED`, localized message, `details.retryAfterSeconds >= 1`, and matching `Retry-After`.
- Five credential attempts succeed or fail on their own merits; the sixth returns `429` and does not reveal whether the password was wrong.
- Catalog browsing uses the catalog maximum and does not consume the clinic maximum.
- `GET /health` is never `429` for limiting and does not consume an allowance.
- A second client address is unaffected.
- A burst across a clock-minute boundary still cannot exceed the rolling span.
- After waiting `retryAfterSeconds`, the next request of that kind succeeds if it is again within the limit.
- `Accept-Language: ar` returns the Arabic 429 message.
- With Redis stopped, login returns `503` and `rateLimit.unavailable`; a clinic read and `GET /health` still succeed.
- Each 429 writes a log line naming client, bucket, and time.

## Production package smoke

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec api npx prisma migrate deploy
```

Then follow [contracts/production-compose.md](./contracts/production-compose.md): health, catalog, upload/download round trip, console port `9001` closed, restart keeps data. Production settings must not use `rustfsadmin`.

Local stores remain:

```bash
docker compose up -d
```

That file may still publish RustFS `9001`.
