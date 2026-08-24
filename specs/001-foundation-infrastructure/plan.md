# Implementation Plan: Phase 0 — Foundation & Infrastructure

**Branch**: `001-foundation-infrastructure` | **Date**: 2026-08-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-foundation-infrastructure/spec.md`

## Summary

Establish the deployable foundation of the clinics platform as a NestJS modular monolith: fail-fast bootstrap with whole-snapshot configuration validation (every offending setting reported at once), PostgreSQL persistence exclusively through Prisma with explicit-command versioned migrations (never auto-applied at boot), a public un-versioned `/health` endpoint reporting exactly three overall states (healthy / degraded / unhealthy) from per-dependency probes, a shared Redis-backed ephemeral cache plus immediate-fail distributed lock service, and a global bilingual (English/Arabic) uniform error envelope driven by message-key catalogs with build-time parity enforcement.

## Technical Context

**Language/Version**: TypeScript 5.x (strict mode, zero implicit `any`) on Node.js 24 LTS (Active LTS; EOL 2028-04-30)

**Primary Dependencies**: NestJS 11.x (`@nestjs/config`, `@nestjs/common`), Prisma ORM 7.x (stable line; v8 still RC — do not adopt), `ioredis` 5.x (Redis client), `nestjs-i18n` 10.x, `class-validator` + `class-transformer` (DTO boundary validation), `zod` (environment/config schema validation only), `jest`, `supertest`, `testcontainers-node`

**Storage**: PostgreSQL 16+ — single source of truth for persistent state; Redis 7+ — ephemeral cache/locks only (never a system of record)

**Testing**: Jest (unit), Supertest (HTTP contract integration), Testcontainers (real disposable PostgreSQL + Redis per suite — engine mocks prohibited)

**Target Platform**: Linux server / containerized Node.js process; local development on any OS with Docker

**Project Type**: Web API backend — single deployable modular monolith (microservice extraction out of scope through Phase 6)

**Performance Goals**: Health endpoint < 500 ms p95 under normal conditions; dependency failure reflected within 5 s; misconfigured startup aborts within 10 s naming 100% of offenders; complete automated suite completes in < 10 minutes in CI-like environment

**Constraints**: All-or-nothing config validation (aggregate report, never first-error-only); no automatic schema changes at startup (explicit command only); graceful shutdown with bounded drain window; no stack traces/internal diagnostics in client responses; every user-facing message resolved from en/ar catalogs with parity-gated builds; pure try-lock semantics (immediate explicit failure, no waiting)

**Scale/Scope**: One service instance scaling horizontally to N instances behind a load balancer (cache/locks must be multi-instance correct); Phase 0 scope: bootstrap + health + persistence base + shared cache/lock primitives + global error handling — no business endpoints, no authentication

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Gate | Status | Notes |
|-----------|------|--------|-------|
| I. Strict Type Safety | TypeScript strict mode; `tsc --noEmit` gates merge; no unjustified `any`/non-null assertions | ✅ PASS | tsconfig strict from scaffold; type-check is a merge gate in CI |
| II. Relational Data Integrity | PostgreSQL sole system of record via Prisma; constraints/FKs in versioned migrations; transactions for multi-row writes | ✅ PASS | Prisma 7.x; `PrismaService` wraps `$transaction` usage guidance; migrations committed with code, applied by explicit command only (FR-022 clarification) |
| III. Validation at the Boundary | Typed DTOs with declarative validation (class-validator via global pipe) rejecting raw payloads with structured localized errors | ✅ PASS | Global `I18nValidationPipe`; separate Zod schema validates environment variables at bootstrap (config ≠ request boundary) |
| IV. Test-First Development (NON-NEGOTIABLE) | Tests written before implementation; Jest + Supertest; infrastructure tests against real containers via Testcontainers — never engine mocks | ✅ PASS | Task ordering in tasks phase will enforce red-green-refactor; PLAN.md's "mock Redis client" note superseded by constitution: unit tests cover pure logic only (token generation, TTL math, status aggregation), Redis/PostgreSQL behavior always tested against real containers |
| V. Localization First | All user-facing messages keyed via nestjs-i18n; en/ar catalogs with full parity; missing key fails build/test gate; per-request locale resolution defaulting to English | ✅ PASS | Catalog-parity Jest gate; `HeaderResolver(['x-custom-lang', 'accept-language'])`; malformed/unsupported locales fall back to English |

**Workflow gates**: micro-spec/tests first → implementation; merge requires green `tsc --noEmit`, lint (no new suppressions), full Jest + Supertest suite including Testcontainers, i18n completeness check, migration review noting constraint/concurrency impact. **All applicable.**

**Post-design re-check (after Phase 1)**: ✅ PASS — design artifacts introduce no deviations; no unjustified complexity (see Complexity Tracking: empty).

## Project Structure

### Documentation (this feature)

```text
specs/001-foundation-infrastructure/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── health.md
│   ├── errors.md
│   └── internal-services.md
├── checklists/
│   └── requirements.md  # Spec quality checklist
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/
├── main.ts                          # Bootstrap: validate env (fail-fast aggregate), enable shutdown hooks, start listener
├── app.module.ts                    # Root module: wires ConfigModule, i18n, infra modules, global pipe/filter
├── config/
│   ├── env.schema.ts                # Zod schema: NODE_ENV, PORT, DATABASE_URL, REDIS_URL (+ env-specific defaults)
│   ├── env.validation.ts            # Aggregates ALL schema issues into one actionable startup report
│   └── configuration.ts             # Typed, validated configuration snapshot accessor
├── common/
│   ├── filters/
│   │   └── http-exception.filter.ts # Global filter producing the uniform error envelope for every failure path
│   └── pipes/
│       └── i18n-validation.pipe.ts  # Wraps ValidationPipe: field-level messages translated per request locale
├── i18n/
│   ├── en/
│   │   ├── validation.json          # Field-level validation message keys
│   │   └── errors.json              # Category/generic fault message keys
│   └── ar/
│       ├── validation.json          # Arabic mirror — parity enforced by test gate
│       └── errors.json
└── modules/
    ├── prisma/
    │   ├── prisma.module.ts         # Global Prisma module
    │   └── prisma.service.ts        # PrismaClient lifecycle: connect on init, disconnect on destroy
    ├── redis/
    │   ├── redis.module.ts          # Global module exporting cache + lock services
    │   ├── redis.service.ts         # set/get/del/expire/increment with fail-fast error semantics
    │   └── distributed-lock.service.ts  # Pure try-lock acquire/release with holder-token safety
    └── health/
        ├── health.module.ts
        ├── health.controller.ts     # GET /health (un-versioned root path)
        └── health.service.ts        # Bounded-timeout probes: DB (critical), cache/lock store (non-critical)
prisma/
├── schema.prisma                    # Datasource + generator; Phase 0 adds no business models
└── migrations/                      # Ordered versioned history; applied ONLY via explicit CLI command
test/
├── setup/                           # Testcontainers helpers: PostgreSQL 16 + Redis 7 lifecycle
├── integration/                     # Supertest HTTP-contract suites; real-store lock concurrency suites
└── e2e/                             # Full-app scenarios incl. broken-config startup abort
```

**Structure Decision**: Single-project (Option 1) adapted to NestJS modular-monolith conventions mandated by PLAN.md (`src/modules/` for feature/infrastructure modules, `src/common/` for cross-cutting concerns, `src/config/` for validated configuration, `src/i18n/` for catalogs). Later phases add feature modules under `src/modules/<domain>/` without touching bootstrap code (FR-004).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None — no constitutional violations; no added complexity beyond what principles demand.
