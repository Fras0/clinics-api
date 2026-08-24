# Implementation Plan: Registration & Sign-In With Renewal Credentials

**Branch**: `003-jwt-authentication` | **Date**: 2026-08-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-jwt-authentication/spec.md`

## Summary

Add an AuthModule delivering public patient self-registration (PATIENT accounts only), email+password sign-in issuing a paired credential set — a ~15-minute tamper-evident signed access proof and a ~7-day renewal proof — and strict single-use renewal rotation backed by a PostgreSQL registry of hashed renewal credentials. Reuse of a rotated renewal credential is treated as replay and terminates the whole session lineage (no grace window). All auth outcomes use keyed localized messages (EN/AR); failed sign-ins return one generic indistinguishable response (unknown email vs wrong password vs deactivated account) with timing equalization via a constant dummy-hash comparison. Builds directly on the Phase 0 foundation and the Phase 1 user domain (002): `User` model, bcrypt cost-12 hashing, i18n error contract.

## Technical Context

**Language/Version**: TypeScript 5.9 strict mode (`tsc --noEmit` gates merges), Node.js >=24 <25

**Primary Dependencies**: NestJS 11, Prisma 7 ORM with `@prisma/adapter-pg`, Zod 4 (env validation), nestjs-i18n 10, class-validator/class-transformer; NEW: `@nestjs/jwt` (HS256 signing/verification of both credential types; Node `crypto` for SHA-256 credential-record digests)

**Storage**: PostgreSQL 16 — new tables (`AuthSession`, `RenewalCredential`) only via committed Prisma migration; PostgreSQL is the system of record for outstanding-renewal verification (FR-006). Redis exists in the stack but is unused by this feature

**Testing**: Jest 30 multi-project (`unit` / `integration` / `e2e`), ts-jest, Supertest, Testcontainers (`postgres:16`, `redis:7`) — engine mocks prohibited

**Target Platform**: Node.js server process; local dev via docker-compose (PostgreSQL 16 + Redis 7); production target Linux containers

**Project Type**: web-service (NestJS modular monolith)

**Performance Goals**: Session renewal completes in under 1 second perceived latency (SC-004); sign-in p95 well under bcrypt-dominated budget (~250 ms at cost 12) so SC-002's first-attempt success is not undermined by timeouts

**Constraints**: One generic localized sign-in failure body for unknown-email / wrong-password / deactivated-account cases with no content or timing signals (FR-007, SC-003); strict replay semantics — any post-rotation use of a renewal credential revokes the entire lineage (FR-005 + Clarifications, no grace window); stored renewal records are SHA-256 digests, raw values unrecoverable (FR-010); PATIENT-only self-registration (FR-001); every message keyed and present in BOTH `src/i18n/en` and `src/i18n/ar` (FR-008, parity gate)

**Scale/Scope**: One bounded module (`src/modules/auth`) plus guard plumbing in `src/common`; one migration adding two tables; thousands of users, session/renewal rows grow with logins — unique-indexed token-digest lookups keep verification O(1); no rate limiting (Phase 6), no password reset / email verification (separate specs per Assumptions)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|-----------|--------|----------|
| I. Strict Type Safety | PASS | New module fully typed; JWT payload/claims defined as explicit interfaces; no `any` escapes; existing `npm run typecheck` gate applies |
| II. Relational Data Integrity | PASS | Rotation is a conditional `UPDATE ... WHERE status = 'ACTIVE'` inside a Prisma transaction (affected-rows = 0 ⇒ replay path) — no read-modify-write race; FKs (`RenewalCredential.sessionId/userId → AuthSession/User`), unique digest index enforced by versioned migration |
| III. Validation at the Boundary | PASS | Register/Login/Renew DTOs validated by class-validator through the global `I18nValidationPipe`; malformed/oversized input rejected before any credential evaluation (Edge Cases) |
| IV. Test-First Development | PASS | Tasks will mandate failing tests first: unit specs (token service, failure-parity logic, replay decision) + Testcontainer integration specs running real register→sign-in→renew→replay flows against real PostgreSQL via Supertest |
| V. Localization First | PASS | New keys under `auth.*` namespace added to BOTH locales; registration/sign-in/renewal failures resolved per request locale (`x-custom-lang` / `Accept-Language`, default en); existing `i18n-parity.spec.ts` fails build on missing keys |

Stack requirements: NestJS / PostgreSQL-via-Prisma / nestjs-i18n / Jest+Supertest+Testcontainers — all honored. Redis intentionally not used: FR-006 requires a *verifiable record*, making PostgreSQL the correct system of record; an allow-list cache would add invalidation complexity with no requirement behind it.

**Post-Phase-1 re-check**: PASS — design introduces no violations; Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/003-jwt-authentication/
├── plan.md                      # This file
├── research.md                  # Phase 0 output — decisions & rationale
├── data-model.md                # Phase 1 output — entities, fields, rules, transitions
├── quickstart.md                # Phase 1 output — end-to-end validation guide
├── contracts/                   # Phase 1 output — HTTP API & internal contracts
│   ├── auth-http-api.md         #   public endpoints, envelopes, status codes
│   ├── internal-services.md     #   TokenService / SessionRegistry / AuthService / guard
│   └── i18n-keys.md             #   message-key catalog additions (EN/AR)
└── tasks.md                     # Phase 2 output (/speckit.tasks — NOT created here)
```

### Source Code (repository root)

```text
prisma/
├── schema.prisma                                    # EDIT: + AuthSession, RenewalCredential models & enum
└── migrations/<timestamp>_init_auth_sessions/migration.sql   # NEW

src/
├── config/
│   ├── env.schema.ts                                # EDIT: + AUTH_JWT_SECRET, AUTH_ACCESS_TTL_SECONDS, AUTH_RENEWAL_TTL_SECONDS
│   └── configuration.ts                             # EDIT: + corresponding snapshot fields
├── common/
│   ├── decorators/public.decorator.ts               # NEW: @Public() marker consumed by the global guard
│   └── guards/jwt-auth.guard.ts                     # NEW: bearer access-credential enforcement (401 envelope)
└── modules/
    └── auth/                                        # NEW module (mirrors users/redis conventions)
        ├── auth.module.ts
        ├── auth.controller.ts                       # POST /auth/register, /auth/login, /auth/renew, GET /auth/me
        ├── auth.service.ts                          # orchestration; single generic-failure builder
        ├── token.service.ts                         # sign/verify access & renewal proofs (HS256, distinct secrets)
        ├── session-registry.service.ts              # lineage + renewal-record lifecycle (rotate/replay/revoke)
        ├── dto/
        │   ├── register.dto.ts
        │   ├── login.dto.ts
        │   └── renew.dto.ts
        └── errors.ts                                # typed domain errors mapped to i18n keys

test/
├── unit/
│   ├── auth-token.spec.ts                           # NEW: claims/expiry/tamper handling
│   └── auth-rules.spec.ts                           # NEW: parity builder, replay decision logic (pure parts)
└── integration/
    ├── auth-registration-signin.integration.spec.ts # NEW (Testcontainers PostgreSQL)
    └── auth-renewal-replay.integration.spec.ts      # NEW (rotation, replay lineage revocation, EN/AR)
```

**Structure Decision**: Extend the established modular-monolith layout — one new domain module under `src/modules/auth` following the flat service-file convention of `src/modules/users` and `src/modules/redis`; cross-cutting guard/decorator live in `src/common`. Schema changes live under `prisma/` as a versioned migration. No frontend or CLI surface is added.

## Complexity Tracking

> No constitution violations — table intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
