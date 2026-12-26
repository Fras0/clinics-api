# Implementation Plan: Clinic Hardening, Session Security & Multi-Copy Observability

**Branch**: `010-hardening-session-observability` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/010-hardening-session-observability/spec.md`

## Summary

Harden the existing NestJS clinic API for shared workstations, suspended accounts, doctor write scope, production defaults, and more than one running copy. Sign-out now ends the renewal lineage. Every protected request reloads the live account. A doctor may upload, confirm, attach radiology, or create a diagram only for a patient they treat. Confirm and attach inspect file magic bytes. Production refuses weak JWT secrets, defaults the catalog off, runs as non-root, and requires a Redis password. Operators get request IDs, JSON logs, live/ready probes, admin audit listing, locked background jobs, and optional OTLP export.

The decisions that carry the weight are in [research.md](./research.md): session sign-out writes both PostgreSQL lineage revocation and a Redis session key; suspension is remembered with `User.sessionsInvalidBefore` and a status-change trigger so reactivation cannot revive old credentials; treating-doctor checks share one helper; readiness fails when Postgres or Redis is down.

## Technical Context

**Language/Version**: TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`, zero implicit `any`) on Node.js 24 LTS (`>=24.0.0 <25.0.0`)

**Primary Dependencies**: NestJS 11, Prisma 7, `nestjs-i18n` 10, existing ioredis `REDIS_CLIENT`, existing `@aws-sdk/client-s3`, `@nestjs/schedule`, `@nestjs/jwt`. New runtime packages: `helmet`; OpenTelemetry SDK and OTLP exporters, loaded only as instrumentation. No collector product is added to this repository.

**Storage**: PostgreSQL remains the system of record. One migration adds `User.sessionsInvalidBefore` and a trigger that bumps it when `status` changes. Existing `RenewalCredential`, `AuthSession`, and `ClinicalAccessAudit` tables are reused. Redis holds access-`jti` revocation, session revocation, and job locks. RustFS holds private files; confirm reads a 16-byte prefix.

**Testing**: Jest 30 unit project for magic bytes, request-id rules, JWT verify options, and the treating-doctor helper. Supertest / Testcontainers integration project against real Postgres, Redis, and RustFS for sign-out lineage, suspended sessions, doctor write scope, magic-byte confirm, audit listing, and health probes. Production packaging is proved by the Compose checks in [quickstart.md](./quickstart.md).

**Target Platform**: Linux containers; business API under `api/v1`; health at `/health`, `/health/live`, and `/health/ready`

**Performance Goals**: Sign-out takes effect within 1 second (FR-002). An administrator can review the first audit page in under 1 minute (SC-012). An operator can find a request in shared logs in under 2 minutes (SC-017). The live-account check is one indexed primary-key read per protected request.

**Constraints**: Generic `auth.access_invalid` and `auth.renewal_invalid` refusals (FR-007, FR-003). PostgreSQL authoritative for status (FR-009). Fail closed if revocation or the live account cannot be read (FR-006, FR-010). Magic-byte mismatch reuses `storage.upload_mismatch` (FR-018). Production catalog off unless explicitly enabled (FR-024). Logs never contain secrets or clinical text (FR-031). Jobs skip when the lock is held or Redis is down (FR-039, FR-040). Every new or reused message key exists in English and Arabic (SC-016).

**Scale/Scope**: Same practice size as earlier phases. Cross-cutting auth, storage, health, logging, jobs, and production runtime. No lab-test attach/list/download, no staff-account creation APIs, no in-repo dashboards, no chart-storage shape change.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|-----------|-----------|--------|
| I. Strict Type Safety | Guard context, audit query DTO, health reports, log fields, and magic-byte helpers are typed. No `any` planned. | PASS |
| II. Relational Data Integrity | Session revoke and audit retention are PostgreSQL writes. The new `sessionsInvalidBefore` column and status trigger are a committed migration. Redis stays ephemeral. Multi-row lineage revoke runs in a transaction. | PASS |
| III. Validation at the Boundary | Audit query filters and pagination use the existing ValidationPipe. Env keys stay Zod-validated at startup. Request IDs that fail the allowed character set are replaced, not trusted. | PASS |
| IV. Test-First Development (NON-NEGOTIABLE) | Pure helpers are red-first unit specs. Session, suspension, doctor scope, magic bytes, audit listing, and health run against Testcontainers. The database engine is not mocked. | PASS |
| V. Localization First (EN & AR) | Refusals reuse existing bilingual keys. Any new key must land in both locales. Client auth failures stay generic. | PASS |
| Normative Tech Stack | NestJS, PostgreSQL+Prisma, Redis, nestjs-i18n, Jest+Supertest+Testcontainers. Helmet and OpenTelemetry are HTTP/observability libraries, not stack substitutions. | PASS |

**Gate result**: No unjustified violations. **Post-design re-check (after Phase 1): still clean.** Contracts add one user-column migration, no Redis source of truth for account status, no boot-time migrate, and no clinical text on the audit listing.

## Project Structure

### Documentation (this feature)

```text
specs/010-hardening-session-observability/
├── plan.md              # This file (/speckit.plan command output)
├── research.md          # Phase 0 output (/speckit.plan command)
├── data-model.md        # Phase 1 output (/speckit.plan command)
├── quickstart.md        # Phase 1 output (/speckit.plan command)
├── contracts/           # Phase 1 output (/speckit.plan command)
│   ├── auth-session-http.md
│   ├── health-http.md
│   ├── clinical-audit-http.md
│   ├── observability.md
│   ├── production-runtime.md
│   ├── internal-services.md
│   └── i18n-keys.md
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 output (/speckit.tasks command - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/
├── main.ts                                         # EXTENDED — JSON logger, Helmet, optional OTEL
├── app.module.ts                                   # EXTENDED — logging, audit query, retention scheduler
├── configure-http-app.ts                           # EXTENDED — request-id middleware; exclude live/ready
├── config/env.schema.ts                            # EXTENDED — distinct secrets, production placeholders, docs default, Redis password, OTEL, INSTANCE_ID
├── config/configuration.ts                         # EXTENDED
├── common/guards/jwt-auth.guard.ts                 # EXTENDED — session revoke, live status/role, cutoff
├── common/access/treating-doctor.ts                # NEW — shared treating-doctor query
├── common/logging/
│   ├── request-id.middleware.ts                    # NEW
│   ├── json-logger.ts                              # NEW
│   └── request-log.interceptor.ts                  # NEW
├── common/rate-limit/rate-limit.classify.ts        # EXTENDED — skip /health/live and /health/ready
├── modules/auth/auth.service.ts                    # EXTENDED — lineage revoke; renew checks ACTIVE and cutoff
├── modules/auth/session-registry.service.ts        # EXTENDED — revokeSession / revokeAllSessionsForUser
├── modules/auth/revocation-registry.service.ts     # EXTENDED — session-level Redis revocation
├── modules/auth/token.service.ts                   # EXTENDED — pin HS256
├── modules/storage/storage.service.ts              # EXTENDED — treating-doctor check; magic-byte confirm
├── modules/storage/object-storage.ts               # EXTENDED — readPrefix
├── modules/storage/rustfs-object-storage.ts        # EXTENDED — ranged get
├── modules/storage/magic-bytes.ts                  # NEW
├── modules/radiology/radiology.service.ts          # EXTENDED — treating-doctor attach; magic bytes
├── modules/diagnostic-diagrams/diagnostic-diagrams.service.ts  # EXTENDED — treating-doctor create
├── modules/health/health.controller.ts             # EXTENDED — live/ready; keep /health
├── modules/audit/                                  # NEW — admin query + retention scheduler
├── modules/follow-ups/follow-up-reminder.scheduler.ts  # EXTENDED — Redis job lock
├── observability/otel.ts                           # NEW — optional OTLP bootstrap
└── i18n/{en,ar}/                                   # EXTENDED only if a new key is required

prisma/schema.prisma                                # EXTENDED — User.sessionsInvalidBefore
prisma/migrations/                                  # NEW — column + status-change trigger
Dockerfile                                          # EXTENDED — USER node
docker-compose.prod.yml                             # EXTENDED — docs default false, Redis password, ready healthcheck
.env.example                                        # EXTENDED

test/
├── unit/
│   ├── magic-bytes.spec.ts
│   ├── request-id.spec.ts
│   ├── jwt-verify-options.spec.ts
│   └── treating-doctor.spec.ts
└── integration/
    ├── auth-signout-lineage.integration.spec.ts
    ├── auth-suspended-session.integration.spec.ts
    ├── doctor-write-scope.integration.spec.ts
    ├── storage-magic-bytes.integration.spec.ts
    ├── clinical-audit-query.integration.spec.ts
    └── health-ready.integration.spec.ts
```

**Structure Decision**: Cross-cutting hardening of the existing NestJS monolith, plus one small audit module. Pure helpers have no Nest imports. Session and audit state stay in PostgreSQL. Redis stays the shared ephemeral store. Production packaging remains repository-root Docker files.

## Complexity Tracking

No constitution violations. The `sessionsInvalidBefore` column is required because clarified FR-008a must keep pre-reactivation credentials dead even when no request arrived during suspension, and this feature does not add a suspend API.
