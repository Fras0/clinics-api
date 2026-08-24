# Research: User Domain & Seed Engine

Feature: `002-user-domain-seeding` | Phase 0 output | 2026-08-24

## D1 — Password hashing library

**Decision**: `bcryptjs` (pure-JS bcrypt), salt rounds = 12, exposed via a `PasswordHashService`.

**Rationale**: Implements the exact bcrypt algorithm and cost semantics mandated by PLAN.md ("minimum 12 salt rounds") with zero native builds — critical because development runs on Windows and production targets Alpine containers; both avoid node-gyp toolchains. Cost 12 is the documented industry-standard floor for interactive logins. Pure-JS verify latency at cost 12 (~200–300 ms) fits the <250 ms budget for login flows and the non-interactive seeding path comfortably.

**Alternatives considered**:
- `bcrypt` (native): faster, but requires native compilation per platform (Windows/Alpine friction, CI cache complexity) — rejected on operational cost.
- `argon2id`: modern winner in general benchmarks, but deviates from the project's explicit PLAN.md mandate; also native-build burden — rejected.

## D2 — Case-insensitive email uniqueness

**Decision**: Canonicalize email to lowercase at the provisioning boundary; store one `email` column with a plain UNIQUE constraint.

**Rationale**: Simplest mechanism that satisfies FR-003 with pure relational guarantees; no extension dependency; trivially testable (`Jane@Example.com` → `jane@example.com`). Display-casing loss is acceptable for v1 (documented tradeoff).

**Alternatives considered**:
- `citext` extension: keeps display casing but adds an extension lifecycle dependency to every environment/migration chain — rejected.
- Functional unique index `lower(email)` via hand-edited raw SQL migration: drifts from Prisma's model of the schema (introspection/migrate friction) — rejected.

## D3 — Seeder execution mechanism

**Decision**: Standalone script `prisma/seed.ts` run through an npm script `db:seed` using `tsx`; loads `.env` via `dotenv`; independent of Prisma CLI seed hooks.

**Rationale**: Prisma 7's config surface (prisma.config.ts) is still settling around built-in seeding; a plain TS entry point is deterministic across Prisma versions, composes with the existing `PrismaPg` adapter pattern, and is directly invokable from integration tests (import the exported `runSeed()`).

**Alternatives considered**:
- `"prisma": { "seed": ... }` package.json hook: couples to CLI behavior that changed across Prisma 6→7 — rejected.
- Compiled JS seeder: extra build step for no benefit — rejected.

## D4 — Duplicate-email races

**Decision**: Rely on PostgreSQL's UNIQUE constraint as the arbiter; catch Prisma's `P2002` unique-violation code and translate it into the typed domain error mapped to `users.email_taken`.

**Rationale**: The database is the single source of truth under concurrency (Constitution II). No advisory locks or check-then-insert logic needed; correctness holds regardless of request interleaving.

**Alternatives considered**: Redis distributed locks for provisioning — pointless serialization for a rare race; rejected.

## D5 — Seeder atomicity & failure posture

**Decision**: The entire seed run executes inside ONE transaction: missing/invalid `SEED_ADMIN_*` config fails fast BEFORE any write (loud actionable error, exit code 1); any mid-run failure rolls back everything.

**Rationale**: Guarantees "identical end state on re-run" (SC-003) and honors the edge case requiring loud configuration failures instead of weak defaults.

## D6 — Account status modeling

**Decision**: `AccountStatus { ACTIVE, SUSPENDED }`, default `ACTIVE`. No runtime transition operation ships in this feature; `PasswordHashService.verify` / account lookup treat SUSPENDED accounts as verification-failing (FR-014), exercised by tests via direct state fixtures.

**Rationale**: Column exists from day one so the authentication spec can enforce rejection without a schema change, while scope stays within the clarified seed-only boundary.
