# Implementation Plan: Role-Based Access Control & Immediate Session Revocation

**Branch**: `004-rbac-token-revocation` | **Date**: 2026-08-25 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-rbac-token-revocation/spec.md`

## Summary

Enforce per-endpoint role authorizations and provide instant logout by blocklisting active access credentials until natural expiry. Deny-by-default authentication already exists (global `JwtAuthGuard` from 003); this feature adds (1) declarative `@Roles()` metadata evaluated by a global `RolesGuard` after authentication, with fail-fast validation of undefined roles, (2) a Redis-backed revocation registry keyed by the access credential's unique `jti`, consulted on every protected request and populated by a new `POST /auth/signout` endpoint, surviving service restarts until expiry, and (3) distinct localized forbidden messaging plus structured security-event logs for every denial and sign-out (FR-011, clarified 2026-08-25).

## Technical Context

**Language/Version**: TypeScript 5.9 (strict mode, zero implicit `any`) on Node.js 24 LTS

**Primary Dependencies**: NestJS 11 (`@nestjs/common`, `@nestjs/core`, `Reflector`-based metadata), `nestjs-i18n` 10, `ioredis` 5, `@nestjs/jwt` 11 (verification only — no new signing changes)

**Storage**: PostgreSQL 16 via Prisma 7 remains the system of record (**no schema changes** — revocation records are ephemeral-by-design, TTL-bound to access-credential validity, and live in Redis 7 per the constitution's "sessions and ephemeral state" mandate)

**Testing**: Jest 30 (unit) + Supertest 7 (HTTP integration) + Testcontainers 11 (real PostgreSQL/Redis containers); Red-Green-Refactor mandatory (Constitution IV)

**Target Platform**: Linux containers (docker-compose: postgres:16, redis:7); Node 24 runtime; API behind `/api/v1` prefix

**Project Type**: Web service (NestJS modular monolith API)

**Performance Goals**: Authorization + revocation lookup adds <100 ms per protected request (SC-005); revocation takes effect within 1 s of sign-out completion (FR-005)

**Constraints**: Fail-closed everywhere — registry unavailability or load NEVER degrades denial to allow (spec Edge Cases); uniform localized rejection envelopes (no cause disclosure, FR-010); bilingual EN/AR message parity enforced by build gate (Constitution V)

**Scale/Scope**: Single-region clinic deployment; revocation blocklist bounded by outstanding access credentials (TTL ≤ access TTL ≈ minutes); ~10 source files touched, ~6 test suites added

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|-----------|-----------|--------|
| I. Strict Type Safety | `@Roles(...roles: Role[])` is typed against the Prisma-generated `Role` enum; guard metadata read back as `Role[]`; `AuthContext` extension is additive and fully typed. No `any` escapes planned. | ✅ PASS |
| II. Relational Data Integrity | No new PostgreSQL entities; no multi-row writes. Revocation records are ephemeral session state explicitly delegated to Redis by the constitution's Technology Stack Requirements ("Redis for caching, sessions, and ephemeral state"); they are TTL-bounded copies, not system-of-record data. PostgreSQL continues as sole system of record. | ✅ PASS |
| III. Validation at the Boundary | Only new inbound surface is `POST /auth/signout` with an EMPTY body — nothing to validate beyond authentication itself; no DTO drift possible. | ✅ PASS |
| IV. Test-First Development (NON-NEGOTIABLE) | Unit specs for `RolesGuard` and `RevocationRegistryService` plus Supertest/Testcontainers integration suite (four-role matrix, sign-out/replay/restart) are written BEFORE implementation; Redis-dependent tests run against real Testcontainer Redis — never mocks. | ✅ PASS |
| V. Localization First (EN & AR) | New key `errors.auth.forbidden` added to BOTH `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`; existing `unit/i18n-parity.spec.ts` fails the gate on missing locales. Unauthorized stays uniformly generic (`auth.access_invalid`); forbidden is distinct (`auth.forbidden`). | ✅ PASS |
| Normative Tech Stack | Uses only NestJS / PostgreSQL+Prisma / Redis+ioredis / nestjs-i18n / Jest+Supertest+Testcontainers. No substitutions. | ✅ PASS |

**Gate result**: No violations — Complexity Tracking table stays empty. Post-design re-check (after Phase 1): still clean — the design introduced no new storage engines, no bypasses of the boundary/filter/guard pipeline, and no untyped metadata.

## Project Structure

### Documentation (this feature)

```text
specs/004-rbac-token-revocation/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── rbac-http-api.md
│   ├── internal-services.md
│   └── i18n-keys.md
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/
├── common/
│   ├── decorators/
│   │   ├── public.decorator.ts          # existing (unchanged) — @Public opt-out
│   │   ├── roles.decorator.ts           # NEW — @Roles(...) metadata + eager role validation (FR-008)
│   │   └── current-auth.decorator.ts    # existing (unchanged signature; richer AuthContext)
│   └── guards/
│       ├── jwt-auth.guard.ts            # EXTENDED — revocation lookup after verification (FR-004)
│       └── roles.guard.ts               # NEW — global post-authentication role enforcement (FR-002/003)
├── modules/
│   ├── auth/
│   │   ├── revocation-registry.service.ts  # NEW — Redis blocklist port (FR-005/006/007)
│   │   ├── auth.controller.ts              # EXTENDED — POST /auth/signout
│   │   ├── auth.service.ts                 # EXTENDED — signOut use-case
│   │   └── errors.ts                       # EXTENDED — ForbiddenAccessError typed error
│   └── demo/
│       └── demo-rbac.controller.ts         # NEW — non-production ADMIN-only probe route (acceptance surface)
├── i18n/
│   ├── en/errors.json                      # EXTENDED — auth.forbidden
│   └── ar/errors.json                      # EXTENDED — auth.forbidden
└── common/filters/http-exception.filter.ts # EXTENDED — FORBIDDEN error category

test/
├── unit/
│   ├── roles-guard.spec.ts                 # NEW — written FIRST (red) before RolesGuard
│   ├── revocation-registry.spec.ts         # NEW — written FIRST (red) before registry
│   └── roles-decorator.spec.ts             # NEW — fail-fast validation of undefined roles
└── integration/
    └── auth-rbac-signout.integration.spec.ts  # NEW — Testcontainers PG+Redis, 4-role matrix,
                                               # sign-out/replay <1s, app-restart survival
```

**Structure Decision**: Single-project layout (Option 1) matching the existing NestJS modular monolith — no new top-level directories. Cross-cutting guards/decorators live under `src/common/` exactly like the 003 predecessors (`public.decorator.ts`, `jwt-auth.guard.ts`); the revocation registry is an auth-domain service under `src/modules/auth/` beside `token.service.ts` and `session-registry.service.ts`, exported by `AuthModule` for the global guard's injection. Global guard ordering (JwtAuthGuard → RolesGuard) follows `APP_GUARD` registration order in `app.module.ts`.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| *(none)* | — | — |
