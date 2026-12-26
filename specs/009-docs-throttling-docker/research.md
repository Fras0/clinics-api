# Phase 0 Research: API Catalog, Request Limits & Production Deployment

**Feature**: `009-docs-throttling-docker` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)

This document resolves every technical unknown in the Technical Context of [plan.md](./plan.md). Each decision records what was chosen, why, and what was rejected.

---

## Decision 1 — The catalog is OpenAPI served by `@nestjs/swagger` 11, mounted at `/api/docs`

**Decision**: Add `@nestjs/swagger` on the NestJS 11 line (`^11.4.8`). Do not take `@nestjs/swagger` 12: that major requires NestJS 12, and this repository is on NestJS 11. Bootstrap builds the document with `DocumentBuilder`, `addBearerAuth()`, and a factory passed to `SwaggerModule.setup('api/docs', ...)`. The UI, `/api/docs-json`, and `/api/docs-yaml` sit outside the `api/v1` prefix, matching the spec assumption. `useGlobalPrefix` stays false.

`API_DOCS_ENABLED` defaults to `true`. When it is `false`, setup is skipped and a small Express handler answers `/api/docs`, `/api/docs-json`, `/api/docs-yaml`, and `/api/docs/*` with `404` and `docs.unavailable`. The catalog is on in production unless an operator turns it off (FR-006).

Controllers that require a session credential receive `@ApiBearerAuth()`. Public routes (`@Public()`) are documented as unauthenticated. The Nest CLI swagger plugin is enabled with `classValidatorShim: true` so existing class-validator DTOs appear as request schemas without hand-writing every field. Role limits are stated on the operation description. The standard error envelope is an extra model referenced from operations.

The same `configureHttpApp` helper used by `src/main.ts` is called from `test/setup/nest-app.ts`, so integration tests see the catalog, the global prefix, and trust-proxy wiring.

**Rationale**: FR-001 through FR-007 need one interactive catalog of every live route, including `/health`, with a place to attach the existing bearer credential. Generating the document from the running Nest application keeps the catalog aligned with FR-007. The swagger plugin is the only practical way to cover the current DTO surface. PLAN.md SPEC-060 named this catalog; the clarified spec named `/api/docs`.

**Alternatives considered**:

- **`@nestjs/swagger` 12.** Rejected. It targets NestJS 12.
- **A hand-written OpenAPI file.** Rejected. It would drift from the live routes, which FR-007 forbids.
- **Mounting the catalog only outside production.** Rejected. The spec defaults the catalog on in every environment and lets a deployment turn it off.
- **Putting the catalog under `/api/v1/docs`.** Rejected. The spec keeps it on a stable unversioned path.

---

## Decision 2 — Request limits are a Redis sliding-window log on the existing ioredis client, not `@nestjs/throttler`

**Decision**: Implement `RateLimitService` with one Lua script on the existing `REDIS_CLIENT`. For a key, the script removes scores older than `now - 60000`, counts the remaining members, and either records the new hit or returns the wait until the oldest remaining hit ages out. Keys:

| Bucket | Key | Default limit |
|---|---|---|
| Clinic operations | `rl:clinic:{client}` | 100 / 60s |
| Credential attempts | `rl:cred:{client}` | 5 / 60s |
| Catalog browsing | `rl:docs:{client}` | 300 / 60s |

A refused request is not recorded, so retries do not extend the wait. `retryAfterSeconds` is `max(1, ceil((oldestScore + 60000 - now) / 1000))`. When both the clinic bucket and the credential bucket would refuse a credential attempt, the wait is the longer of the two.

Classification, in order:

1. `GET /health` — skip every bucket.
2. Catalog paths (`/api/docs`, `/api/docs-json`, `/api/docs-yaml`, and `/api/docs/...`) — catalog bucket only.
3. `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/renew` — clinic bucket and credential bucket.
4. Every other request — clinic bucket.

The limiter is Express middleware registered in `AppModule` so it runs for Nest routes and for Swagger UI assets. It runs before JWT authentication, so unauthenticated floods are counted. `GET /health` never increments a bucket.

If Redis cannot run the script:

- Credential routes answer `503` with `rateLimit.unavailable` and do not create or renew a session.
- Clinic operations and catalog browsing continue.

`RATE_LIMIT_ENABLED` defaults to `true`. The integration helper sets it to `false` unless a suite turns it on, so existing suites that share one client address are not broken by the 100-request default. Rate-limit suites enable it and may lower the three maxima.

**Rationale**: The clarified spec requires a rolling 60-second span, shared counts across API copies, three independent buckets, a fail-closed/fail-open split, and a wait in whole seconds. `@nestjs/throttler` defaults to in-memory storage, a per-route tracker, and one failure mode. Redis storage adapters exist, but meeting this spec would still replace the tracker, the guard, the exception body, and the Redis-outage behaviour. A Lua sliding-window log on the Redis connection the process already owns is the smaller correct design. PLAN.md named throttler as the capability; the constitution does not require that package.

**Alternatives considered**:

- **`@nestjs/throttler` with in-memory storage.** Rejected. Counts would not be shared across copies (FR-014), and the default window is not the clarified rolling span.
- **`@nestjs/throttler` plus a Redis storage adapter.** Rejected as the primary design. It adds packages and still needs a custom guard for three buckets, health exemption, localized 429 bodies, and the Redis-outage split.
- **A fixed clock-minute counter.** Rejected by the 2026-12-26 clarification.
- **Counting catalog assets against the clinic bucket.** Rejected by the clarification that catalog browsing has its own 300-request allowance.

---

## Decision 3 — The client address is `req.ip`, and forwarded headers are trusted only when `TRUST_PROXY=true`

**Decision**: Add `TRUST_PROXY`, default `false`. When it is `true`, `configureHttpApp` calls `app.set('trust proxy', 1)` so Express treats the immediate reverse proxy as trusted and `req.ip` becomes the original client address. When it is `false`, `X-Forwarded-For` is ignored and the socket address is the client. The limiter keys on that address after IPv6-mapped IPv4 addresses are normalized to IPv4.

**Rationale**: FR-008 requires the original client address behind a trusted entry point, and requires an address supplied by an untrusted caller to be ignored. Trusting forwarded headers by default would let any caller pick their own rate-limit identity.

**Alternatives considered**:

- **Always trust `X-Forwarded-For`.** Rejected. An untrusted caller could rotate the header and bypass the limit.
- **Key by authenticated user id.** Rejected. The spec identifies a client by network address, and credential routes are often unauthenticated.
- **A configurable list of trusted proxy addresses.** Deferred. A single hop flag is enough for the single-host production package. A longer proxy chain can be a later operations change.

---

## Decision 4 — A 429 uses the existing envelope, `details.retryAfterSeconds`, and the `Retry-After` header

**Decision**: Add error category `RATE_LIMITED` for HTTP 429. The body stays the Phase 0 envelope and adds `details: { retryAfterSeconds: <integer >= 1> }`. The filter sets `Retry-After` to the same integer. The localized `message` includes that wait through nestjs-i18n interpolation (`rateLimit.exceeded`). Remaining counts are not returned.

Credential counting failure stays `503` / `SERVICE_UNAVAILABLE` with `rateLimit.unavailable`. Catalog-off stays `404` / `NOT_FOUND` with `docs.unavailable`.

Each 429 writes one Nest `Logger` warning: `rate-limit exceeded client=<addr> bucket=<clinic|credential|catalog>`. No new table and no audit query route.

**Rationale**: FR-010 requires the standard error shape, a whole-second wait, no remaining-count internals, and a structured security log. The envelope already allows optional `details`. Reusing `Logger` matches authentication and access-denial recording.

**Alternatives considered**:

- **Header only, no body field.** Rejected. The spec says the refusal itself states the wait, and clients already read the envelope.
- **A new audit table.** Rejected by the clarification: structured logs only.
- **HTTP 429 with a raw English string.** Rejected by constitution V.

---

## Decision 5 — Production is a second Compose file; local `docker-compose.yml` stays the store-only stack

**Decision**: Keep `docker-compose.yml` as the local development stack: Postgres 16, Redis 7, RustFS `1.0.5`, including console port `9001`. Add `Dockerfile` and `docker-compose.prod.yml`.

The image is multi-stage on `node:24-alpine`: install, `prisma generate`, `nest build`, then a production runner with production `node_modules`, `dist/`, `prisma/`, and the Prisma CLI so an operator can migrate. The API process never migrates or seeds. The i18n loader is changed to read catalogs from a path that exists in both `src/i18n` (dev) and `dist/i18n` (compiled), because the current loader reads `process.cwd()/src/i18n`, which a slim image would not contain.

`docker-compose.prod.yml` runs `api`, `postgres:16`, `redis:7`, and `rustfs/rustfs:1.0.5`. Named volumes persist all three stores. Each store has a health check. `api` waits for `service_healthy`. `STORAGE_ENDPOINT=http://rustfs:9000`. `STORAGE_PUBLIC_ENDPOINT` comes from the environment. Production publishes the API port and RustFS `9000` only. Port `9001` is not published. Postgres and Redis stay on the internal network. Secrets come from the environment, not from image layers. `NODE_ENV=production` keeps the existing rejection of `rustfsadmin`.

Operator sequence: start the package, run `prisma migrate deploy` inside the API container, optionally seed the administrator, then use the API. Restart without deleting volumes keeps data.

**Rationale**: FR-017 through FR-025 and FR-021. The current compose file is the local store stack the spec says must remain usable. Production must not publish the file-store console. Migrations stay explicit.

**Alternatives considered**:

- **Replacing `docker-compose.yml` with the production stack.** Rejected. Local development currently runs the API on the host against published store ports.
- **Publishing the RustFS console in production.** Rejected by the 2026-12-26 clarification.
- **Running migrations in the API entrypoint.** Rejected by foundation FR-022.
- **`latest` or MinIO.** Rejected by the RustFS decision already recorded for feature 007.

---

## Decision 6 — Catalog completeness is proven from the live OpenAPI document

**Decision**: An integration test fetches `/api/docs-json` and asserts that `/health` and a representative route from each live controller family are present, that protected operations declare bearer security, and that public auth and health operations do not. A second assertion compares the document's path+method set to the Nest application's registered routes, excluding the catalog's own UI routes. Demo routes are expected only when `DemoModule` is mounted.

**Rationale**: FR-007 and SC-002 require the catalog to match the running system. Comparing the generated document to registered routes catches a missing decorator or a route the plugin skipped.

**Alternatives considered**:

- **A snapshot of the whole OpenAPI file.** Rejected. It would churn on every description edit without proving completeness.
- **Manual Swagger UI inspection only.** Rejected. SC-002 is a 100% match and needs an automated gate.
