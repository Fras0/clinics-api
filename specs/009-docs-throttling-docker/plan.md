# Implementation Plan: API Catalog, Request Limits & Production Deployment

**Branch**: `009-docs-throttling-docker` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/009-docs-throttling-docker/spec.md`

## Summary

Deliver Phase 6 of the roadmap (PLAN.md SPEC-060) as production hardening of the existing NestJS monolith: an interactive OpenAPI catalog at `/api/docs`, per-client request limits, and a production Compose package that runs the API with PostgreSQL, Redis, and RustFS.

Three decisions carry the weight. **The catalog is generated from the live application** by `@nestjs/swagger` 11 and can be turned off with `API_DOCS_ENABLED`. **Request limits are a Redis sliding-window log** on the ioredis client the process already owns, with separate clinic, credential, and catalog buckets, a rolling 60-second span, and a fail-closed rule for register/login/renew when Redis is down. **`@nestjs/throttler` is not used**: its defaults are in-memory, often per-route, and a single failure mode, which cannot meet the clarified rolling-window and shared-count rules without replacing most of the library. That choice is recorded in [research.md](./research.md) Decision 2.

Local `docker-compose.yml` stays the store-only development stack and may still publish the RustFS console. Production uses `docker-compose.prod.yml`, publishes the API and RustFS `9000` only, and never migrates or seeds at process start.

## Technical Context

**Language/Version**: TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`, zero implicit `any`) on Node.js 24 LTS (`>=24.0.0 <25.0.0`)

**Primary Dependencies**: NestJS 11, Prisma 7, `nestjs-i18n` 10, existing ioredis `REDIS_CLIENT`. New runtime package: `@nestjs/swagger` `^11.4.8` (NestJS 11 line; not swagger 12). Nest CLI swagger plugin with `classValidatorShim`. No `@nestjs/throttler`.

**Storage**: No new PostgreSQL tables or migrations. Redis holds three sliding-window logs per client address (`rl:clinic:*`, `rl:cred:*`, `rl:docs:*`), TTL refreshed to 60 seconds. Redis is not the system of record. Production volumes persist Postgres, Redis AOF, and RustFS data.

**Testing**: Jest 30 unit project for path classification, client-address normalization, wait-second math, and env parsing. Supertest / Testcontainers integration project against real Postgres, Redis, and RustFS for catalog completeness, 429/503 behaviour, health exemption, and fail-open/fail-closed. Ordinary integration suites set `RATE_LIMIT_ENABLED=false`. Production packaging is proved by the Compose smoke in [quickstart.md](./quickstart.md).

**Target Platform**: Linux containers; business API under `api/v1`; catalog at `/api/docs`; health at `/health`

**Performance Goals**: Catalog open and one named operation readable in under 2 minutes (SC-001). Production package healthy in under 3 minutes on a prepared host (SC-008). Rate-limit check is one Redis Lua call on the request path.

**Constraints**: Rolling 60-second span, not a clock-minute reset (FR-008). Defaults 100 clinic / 5 credential / 300 catalog (FR-007a, FR-008, FR-009). Health exempt (FR-012). 429 carries localized message, `details.retryAfterSeconds` >= 1, and `Retry-After` (FR-010). Credential routes 503 when counting is unavailable; other routes continue (FR-015). Catalog off returns 404 (FR-006). Production rejects `rustfsadmin` and does not publish RustFS `9001` (FR-020, FR-022). No migrate or seed on boot (FR-021). Every new message key exists in English and Arabic (SC-012).

**Scale/Scope**: Same practice size as earlier phases. Cross-cutting middleware plus Swagger bootstrap, DTO/plugin annotation, env keys, Dockerfile, and a second Compose file. No change to booking, clinical, radiology, or dashboard business rules.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|-----------|-----------|--------|
| I. Strict Type Safety | Limit buckets, env flags, and OpenAPI security metadata are typed. Redis Lua results are parsed into a named `{ allowed, retryAfterSeconds }` result. No `any` planned. | PASS |
| II. Relational Data Integrity | No new tables, writes, or migrations. Rate-limit state is ephemeral Redis data and is not a system of record. | PASS |
| III. Validation at the Boundary | New env keys are Zod-validated at startup with the existing aggregate report. No new request body. Catalog-off and limit refusals still go through the localized envelope. | PASS |
| IV. Test-First Development (NON-NEGOTIABLE) | Classification, wait math, and address normalization are red-first unit specs. Catalog completeness, 429/503, health exemption, and Redis-outage behaviour run against Testcontainers Redis. The database engine is not mocked. | PASS |
| V. Localization First (EN & AR) | New keys `rateLimit.exceeded`, `rateLimit.unavailable`, and `docs.unavailable` in both locales. Catalog descriptions may stay in one language; live errors from tried calls remain bilingual, as the spec assumes. | PASS |
| Normative Tech Stack | NestJS, PostgreSQL+Prisma, Redis, nestjs-i18n, Jest+Supertest+Testcontainers. `@nestjs/swagger` is documentation generation, not a stack substitution. Redis remains the ephemeral store. | PASS |

**Gate result**: No unjustified violations. **Post-design re-check (after Phase 1): still clean.** Contracts add no retained rate-limit table, no production console port, and no boot-time migration. Ordinary integration suites disable limiting so the new cross-cutting check does not change earlier business contracts.

## Project Structure

### Documentation (this feature)

```text
specs/009-docs-throttling-docker/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── catalog-http.md
│   ├── rate-limit-http.md
│   ├── production-compose.md
│   ├── internal-services.md
│   └── i18n-keys.md
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/
├── main.ts                                         # EXTENDED — configureHttpApp, catalog setup
├── app.module.ts                                   # EXTENDED — i18n path, rate-limit middleware
├── configure-http-app.ts                           # NEW — prefix, trust proxy, catalog mount
├── config/env.schema.ts                            # EXTENDED — docs, rate-limit, trust-proxy keys
├── config/configuration.ts                         # EXTENDED
├── common/filters/http-exception.filter.ts         # EXTENDED — RATE_LIMITED, Retry-After
├── common/rate-limit/
│   ├── rate-limit.middleware.ts                    # NEW — classify, count, refuse
│   ├── rate-limit.service.ts                       # NEW — Redis Lua sliding window
│   ├── rate-limit.classify.ts                      # NEW — PURE path/method buckets
│   ├── client-address.ts                           # NEW — PURE IP normalization
│   └── errors.ts                                   # NEW
├── openapi/
│   └── error-envelope.dto.ts                       # NEW — documented error shape
└── i18n/{en,ar}/errors.json                        # EXTENDED

Dockerfile                                          # NEW — multi-stage Node 24 Alpine
docker-compose.yml                                  # UNCHANGED role — local stores, console published
docker-compose.prod.yml                             # NEW — api + stores, no console port
.dockerignore                                       # EXTENDED if needed
.env.example                                        # EXTENDED
nest-cli.json                                       # EXTENDED — swagger plugin

test/
├── setup/nest-app.ts                               # EXTENDED — configureHttpApp, RATE_LIMIT_ENABLED=false default
├── unit/
│   ├── rate-limit-classify.spec.ts                 # NEW (red first)
│   ├── client-address.spec.ts                      # NEW (red first)
│   └── rate-limit-env.spec.ts                      # NEW (red first)
└── integration/
    ├── api-docs.integration.spec.ts                # NEW — catalog on/off, completeness, bearer try
    └── rate-limit.integration.spec.ts              # NEW — 100/5/300, rolling span, 429 wait, health skip, 503
```

**Structure Decision**: Cross-cutting bootstrap and middleware, not a new business module. Pure classification and address helpers have no Nest imports. Redis counting stays on the existing global `REDIS_CLIENT`. Production packaging is repository-root Docker files. Local store Compose is left in place.

## Complexity Tracking

No constitution violations. `@nestjs/throttler` was rejected because the clarified rolling window, three buckets, shared Redis counts, and split Redis-outage behaviour would still require a custom storage and guard. The Lua limiter uses the Redis client the process already owns.
