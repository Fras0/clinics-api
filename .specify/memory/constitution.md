<!--
=== SYNC IMPACT REPORT ===
Version change: (none — unfilled template) → 1.0.0
Modified principles: N/A (initial ratification; all template placeholders filled)
Added sections:
  - Core Principles I–V: Strict Type Safety; Relational Data Integrity;
    Validation at the Boundary; Test-First Development (NON-NEGOTIABLE);
    Localization First (English & Arabic)
  - Technology Stack Requirements
  - Development Workflow & Quality Gates
  - Governance
Removed sections: none
Follow-up TODOs: none
===
-->

# Physio Constitution

## Core Principles

### I. Strict Type Safety

TypeScript strict mode MUST remain enabled with zero implicit `any` across all source,
test, and configuration code. Explicit `any`, `as any`, and non-null assertion escapes
MUST be justified in review and MUST NOT be used to silence domain-model typing.
Type-checking failures (`tsc --noEmit`) MUST gate every merge.
**Rationale**: A booking system's correctness depends on compile-time guarantees that
catch contract drift between modules before runtime failures reach users.

### II. Relational Data Integrity

PostgreSQL MUST be the single source of truth for persistent state. All entity
relationships, foreign key constraints, uniqueness rules, and concurrency locks MUST be
enforced at the database level through versioned Prisma migrations. Multi-row writes
MUST be wrapped in database transactions. Document-oriented databases (e.g., MongoDB)
are rejected for booking-critical data because they lack relational integrity guarantees.
**Rationale**: Double-bookings, orphaned records, and lost updates are unacceptable in a
reservation domain; only relational constraints prevent them under concurrency.

### III. Validation at the Boundary

All data entering the API MUST be validated at the boundary before reaching business
logic, using typed DTOs with declarative validation (class-validator via the global
ValidationPipe). Invalid or unknown input MUST be rejected with a structured,
localized error response. Raw request payloads MUST NOT be trusted downstream.
**Rationale**: Uniform validation prevents invalid state from ever entering the domain
and produces predictable, translatable error contracts for clients.

### IV. Test-First Development (NON-NEGOTIABLE)

Every micro-spec MUST mandate unit and integration test specifications written prior to
business implementation code in OpenCode. The Red-Green-Refactor cycle MUST be
followed: failing tests first, minimal implementation, then refinement. Unit tests run
with Jest; HTTP-contract integration tests run with Supertest; infrastructure-dependent
tests (PostgreSQL, Redis) run against real containers via Testcontainers — never mocks
of the database engine.
**Rationale**: Tests written first encode the specification; implementation exists to
satisfy them, not the reverse.

### V. Localization First (English & Arabic)

All exception messages MUST be message keys resolved through nestjs-i18n from day one —
hardcoded user-facing strings are prohibited. Every interaction exposed to users (API
responses, validation errors, business exceptions) MUST be available in both English
and Arabic. Locale resolution MUST be supported per request, defaulting to English. A
missing translation key in either locale MUST fail the build/test gate.
**Rationale**: Retrofitting localization after features ship is costly and error-prone;
keying messages from day one makes bilingual delivery verifiable instead of aspirational.

## Technology Stack Requirements

The following stack is normative. Substituting any component requires a constitution
amendment with recorded rationale:

- **Framework**: NestJS (TypeScript, strict mode).
- **Database**: PostgreSQL accessed exclusively through Prisma ORM; schema changes only
  via committed migrations.
- **Cache & Session Management**: Redis for caching, sessions, and ephemeral state;
  Redis MUST NOT replace PostgreSQL as the system of record.
- **Internationalization**: nestjs-i18n for all user-facing message resolution.
- **Testing & Quality**: Jest (unit), Supertest (HTTP integration), Testcontainers
  (real infrastructure in integration tests).

## Development Workflow & Quality Gates

1. **Micro-spec first**: Each feature begins with a micro-spec defining behavior and
   its test specifications; implementation code follows only after tests exist and fail.
2. **Quality gates** — a change is mergeable only when ALL pass:
   - TypeScript strict type-check (`tsc --noEmit`) with zero errors.
   - Lint passes with no new suppressions.
   - Full Jest + Supertest suite green, including Testcontainer-based integration tests.
   - i18n completeness verified: every new/changed message key exists in English AND
     Arabic resource files.
   - Schema changes reviewed as Prisma migrations with constraint/concurrency impact noted.
3. **Review accountability**: Reviewers MUST verify constitutional compliance
   (validation coverage, typed DTOs, keyed messages, transaction usage) alongside
   functional correctness.

## Governance

This constitution supersedes all other development practices, conventions, and ad-hoc
decisions within the project.

- **Amendment procedure**: Amendments MUST be documented in this file with a Sync Impact
  Report entry, an updated semantic version, and — for principle changes — a migration
  plan describing how existing code comes into compliance.
- **Versioning policy**: MAJOR for incompatible governance/principle removals or
  redefinitions; MINOR for new principles or materially expanded guidance; PATCH for
  clarifications and non-semantic refinements.
- **Compliance review**: Every PR/review MUST verify compliance; complexity not demanded
  by these principles MUST be rejected. Runtime development guidance lives in feature
  specs and plans, which derive their constraints from this document.

**Version**: 1.0.0 | **Ratified**: 2026-08-24 | **Last Amended**: 2026-08-24
