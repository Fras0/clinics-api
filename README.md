# clinics-api

Clinics platform API — NestJS modular monolith. This repository currently contains
**Phase 0: Foundation & Infrastructure** only (bootstrap, health, persistence base,
shared cache/lock primitives, bilingual error envelope). No business endpoints exist yet.

## Prerequisites

- **Node.js 24 LTS** (`node -v` ≥ 24)
- **Docker** running (disposable backing stores + Testcontainers)
- npm (bundled)

## Quickstart

```bash
npm ci

cp .env.example .env    # then adjust values if needed

docker compose up -d    # postgres:16 on :5432, redis:7 on :6437
```

### Migrations — explicit command ONLY

```bash
npm run db:migrate        # prisma migrate deploy (test/staging/production)
npm run db:migrate:dev    # prisma migrate dev   (authoring migrations locally)
```

> **The application NEVER runs schema changes at boot (FR-022).**
> Migrations are versioned under `prisma/migrations/` and applied exclusively via the
> explicit commands above, by people or deployment pipelines — never automatically.

### Start & verify

```bash
npm run start:dev         # watch mode
curl -s http://localhost:3000/health
# → {"status":"healthy","components":{"database":"up","cacheLockStore":"up"}}
```

Business routes are namespaced under `/api/v1`; probe routes (`GET /health`) stay on the
un-versioned root path.

## Quality gates (all required before merge)

```bash
npm run typecheck         # tsc --noEmit — strict-mode gate
npm run lint              # ESLint — zero-new-suppression policy
npm test                  # unit tests
npm run test:integration  # Supertest + Testcontainers (real PostgreSQL & Redis)
npm run test:e2e          # full-app scenarios incl. broken-config startup abort
npm run test:all          # everything above, one command
```

Additional scripts: `build` (nest build), `start:prod` (node dist/main.js),
`format:check` (Prettier).

## Localization audit (Phase 0 / SC-007)

Audited 2026-08-24 by scanning all of `src/` for client-visible string literals:

| Location | Finding |
|---|---|
| `src/common/filters/http-exception.filter.ts` | Every response message resolves from catalog keys (`errors.*`) per request locale. The only literals are the contract-mandated **English fallback** texts used when translation itself fails (`FALLBACK_TEXT`). |
| `src/common/pipes/i18n-validation.pipe.ts` | Field messages come exclusively from DTO constraint keys translated via nestjs-i18n. |
| `src/modules/demo/dto/demo-validate.dto.ts` | Constraint messages are catalog keys (`validation.email.invalid`, `validation.age.integer`, `validation.age.positive`) present in BOTH locales. |
| `src/i18n/{en,ar}/*.json` | Key parity enforced by `test/unit/i18n-parity.spec.ts` (FR-017 gate). |
| Health endpoint | Returns fixed contract tokens (`healthy/degraded/unhealthy/up/down`) — explicitly exempt as non-prose per `contracts/health.md`. |

Result: **PASS** — every user-facing message traces to a bilingual catalog key; no
hardcoded prose reaches clients.

