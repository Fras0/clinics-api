# Data Model: Role-Based Access Control & Immediate Session Revocation

Feature: `004-rbac-token-revocation` | Date: 2026-08-25

**No Prisma schema changes.** PostgreSQL remains untouched; this feature's only new
state is ephemeral Redis state explicitly delegated there by the constitution
("sessions and ephemeral state"). Entities below follow spec.md "Key Entities".

## 1. Role Restriction Rule (in-process metadata)

Declarative statement attached to a route, listing the business roles allowed to invoke it.

| Aspect | Value |
|--------|-------|
| Carrier | Reflector metadata under key `roles` (`ROLES_KEY`) |
| Producer | `@Roles(...roles: Role[])` — `src/common/decorators/roles.decorator.ts` |
| Element type | Prisma-generated `Role` enum member (`ADMIN`, `DOCTOR`, `RECEPTIONIST`, `PATIENT`) |
| Scope override | Method-level wins over class-level (`Reflector.getAllAndOverride(handler → class)`) |
| Absent / empty | Capability available to ALL authenticated roles (FR-002); anonymous still denied by JwtAuthGuard |
| Validation rule | Every element MUST be a defined `Role`; violation throws at decoration time = module load = startup/deployment (FR-008 fail-fast) |

## 2. Revocation Record (ephemeral Redis entity)

Registry entry binding one access credential's unique identifier to its remaining
validity — the source of truth for immediate sign-out enforcement.

| Aspect | Value |
|--------|-------|
| Key | `auth:revoked:{jti}` — `jti` is the `randomUUID()` minted per access credential (FR-007 unguessable unique identifier) |
| Value | `sid` (session id, ops-correlation only; no token material, no PII beyond existing log ids) |
| TTL | `floor(exp − now)` seconds from verified claims, clamped to minimum `1` (FR-005 effectiveness window); never set when already ≤ 0 |
| Write | `SET … EX ttl` — atomic create-with-expiry via `CacheService.set` (positive-TTL enforced at boundary) |
| Read | `EXISTS`-equivalent `get` on EVERY protected request after cryptographic verification (FR-004), before RolesGuard runs |
| Lifecycle | active credential → (sign-out) revoked → auto-purged at natural expiry → presentation still rejected by expiry alone (spec Edge Case) |
| Durability | Survives API service restarts (keys live in Redis, D3); Redis AOF everysec caps crash loss ≈ 1 s |
| Failure mode | Unreadable store ⇒ request DENIED with generic unauthorized envelope + logged reason (fail-closed, D2) — never degrade to allow |

State transitions:

```text
                    sign-out (POST /auth/signout)
  AccessCredential ────────────────────────────▶ Revoked (key present)
       │                                              │ natural expiry elapses
       │ (no sign-out)                                ▼
       ▼                                        Purged (key expired);
  Natural expiry                                 rejection continues via exp check
  (never blocklisted)
```

## 3. Authenticated Request Context (extended)

Verified claims carried by every authorized request, consumed by authorization checks.

| Field | Type | Source | Notes |
|-------|------|--------|-------|
| userId | string (uuid) | `sub` claim | unchanged from 003 |
| role | `Role` | `role` claim | validated against enum at verification (unchanged) |
| sessionId | string (uuid) | `sid` claim | unchanged from 003 |
| jti | string (uuid) | `jti` claim | **NEW** — revocation key identity (D10) |
| exp | number (epoch seconds) | `exp` claim | **NEW** — revocation TTL computation (D10) |

Populated by `JwtAuthGuard` ONLY after verification succeeds AND no revocation entry is
found for `jti`. Injected into handlers via `@CurrentAuth()` (additive change; existing
consumers unaffected).

## Relationship to existing entities

- `AuthSession` / `RenewalCredential` (PostgreSQL, 003): UNCHANGED. Sign-out does not
  mutate them — per spec Assumptions, only the presenting access credential is blocked;
  renewal lineage lifecycle stays governed by 003 rotation/replay rules.
- `User.role` (PostgreSQL, 002): read path only — role arrives via signed claims and is
  re-checked against the enum at verification time.
