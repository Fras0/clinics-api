# Research: Role-Based Access Control & Immediate Session Revocation

Feature: `004-rbac-token-revocation` | Date: 2026-08-25

All NEEDS CLARIFICATION items from Technical Context resolved below. Every decision is
grounded in the existing 003 codebase (verified by direct inspection) and the constitution.

## D1 — Revocation store: Redis denylist keyed by access-credential `jti`

**Decision**: Revoked access credentials are recorded in Redis as keys
`auth:revoked:{jti}` (value = `sid`, for ops correlation only) with `SET … EX <ttl>`
where `ttl = exp − now` seconds from the verified claims, clamped to a minimum of 1 s.
Lookups happen on every protected request inside `JwtAuthGuard` after cryptographic
verification succeeds.

**Rationale**: The spec's Assumptions explicitly budget revocation lookups "from a fast
in-memory registry rather than the primary database", and the constitution delegates
"sessions and ephemeral state" to Redis. Keys are TTL-bounded to the outstanding access
credential lifetime (~minutes), so the blocklist is ephemeral-by-design — entries vanish
exactly when natural expiry alone suffices to reject (spec Edge Case). `jti` is a
`randomUUID()` minted at sign-in/renewal, satisfying FR-007's unguessable unique
credential identifier; per-credential keying makes collateral revocation impossible.

**Alternatives considered**:
- *PostgreSQL table + cache*: rejected — turns the blocklist into system-of-record data,
  contradicting the spec's performance assumption and adding write amplification on every
  sign-out for data that self-destructs within minutes.
- *In-process Map*: rejected — violates FR-006 (no restart survival, no multi-instance
  visibility).
- *Revoke whole session lineage (`sid`) instead of `jti`*: rejected — spec Assumptions
  scope sign-out to "only the presenting credential"; lineage termination remains the
  renewal-replay path's job (003).

## D2 — Registry outage semantics: fail closed with the generic unauthorized envelope

**Decision**: If the revocation lookup cannot be completed (Redis unavailable /
connectivity failure), `JwtAuthGuard` rejects the request with the SAME generic localized
401 envelope (`auth.access_invalid`) used for missing/expired/tampered credentials, and
logs the infrastructure cause server-side (`reason=revocation_check_unavailable`, FR-011).

**Rationale**: Spec Edge Cases mandate "Every protected request is checked; denial
behavior never degrades to allow." Honoring a request whose revocation state is unknown
would degrade to allow. Answering 503 would leak the distinction between "bad credential"
and "store down" and contradicts US1's uniform-rejection language; the generic 401 keeps
the external contract uniform while structured logs preserve operability. `CacheService`
already converts connectivity faults into typed `CacheStoreUnavailableError`
(`enableOfflineQueue: false`), so detection is explicit, not heuristic.

**Alternatives considered**:
- *Degrade-open (skip check when Redis is down)*: rejected — directly violates the edge case.
- *503 SERVICE_UNAVAILABLE*: rejected — honest but non-uniform; couples client-visible
  behavior to internal store health and breaks SC-001's "100% rejected" symmetry.

## D3 — Restart durability: Redis AOF persistence; test proves app-restart survival

**Decision**: Enable Redis append-only persistence in docker-compose
(`--appendonly yes --appendfsync everysec`). FR-006 ("revocations persist across service
restarts") is validated in integration tests by restarting the NestJS application against
the same Testcontainer Redis; AOF additionally covers a Redis-process restart.

**Rationale**: FR-006 names *service* restarts as the survival requirement. The API
service restarting while Redis retains keys is the guaranteed-enforcement path and is
deterministically testable with Testcontainers. AOF everysec caps worst-case loss at ~1 s
of writes — comfortably inside FR-005's 1-second effectiveness budget and invisible for
SC-004 given sign-outs are low-frequency events.

**Alternatives considered**:
- *Dual-write to PostgreSQL*: rejected in D1 (system-of-record creep); revisit only if a
  future phase requires audit-grade revocation history (out of scope — clarified 2026-08-25:
  structured log entries only, no dedicated audit storage).

## D4 — Enforcement pipeline order: JwtAuthGuard → RolesGuard via APP_GUARD registration

**Decision**: Register a second global guard (`RolesGuard`) after `JwtAuthGuard` in
`AppModule.providers`. Nest executes `APP_GUARD`s in registration order, so authentication
(verification + revocation check) always completes before role evaluation.

**Rationale**: Guarantees the spec's precedence rule — unauthorized beats forbidden when a
credential is both revoked and role-mismatched (Edge Case) — without coupling the two
guards or duplicating verification logic. Keeps each guard single-purpose and independently
unit-testable.

**Alternatives considered**:
- *One combined guard*: rejected — merges two distinct concerns, complicates unit specs,
  and makes future policy guards (e.g., ownership checks) harder to insert.
- *Per-controller `@UseGuards(RolesGuard)`*: rejected — opt-in authorization contradicts
  FR-002's secure-by-default posture; global registration means forgetting the guard can
  never silently open a route.

## D5 — Role declaration: typed `@Roles(...roles: Role[])` metadata validated eagerly

**Decision**: New `src/common/decorators/roles.decorator.ts`: `export const Roles =
(...roles: Role[]) => SetMetadata(ROLES_KEY, roles)`, where the factory **validates every
argument against the Prisma-generated `Role` enum set at decoration time** (module-load /
bootstrap), throwing immediately on an undefined role (FR-008 fail-fast). `RolesGuard`
reads metadata back through `Reflector.getAllAndOverride<Role[]>(ROLES_KEY, [handler,
class])`; absent/empty metadata ⇒ any authenticated role passes (FR-002 default-open to
authenticated users, still denied-by-default to anonymous).

**Rationale**: TypeScript typing catches typos at compile time; the eager runtime check
catches dynamically-computed role references at startup rather than first-request — exactly
the "rejected at startup/deployment time rather than silently failing open" requirement.
Mirrors the existing `@Public()` Reflector-metadata pattern, so class-level and
method-level overrides behave identically to what reviewers already know.

**Alternatives considered**:
- *Stringly-typed roles validated lazily in the guard*: rejected — first failing request
  could arrive days after deploy; violates fail-fast intent.
- *Startup route scan of all metadata*: redundant — eager factory validation subsumes it
  with less machinery.

## D6 — Forbidden contract: new FORBIDDEN error category + `auth.forbidden` key

**Decision**: Add `FORBIDDEN` to the filter's `ErrorCategory` taxonomy (envelope stays
structurally identical). `RolesGuard` throws a typed error carrying `i18nKey:
'auth.forbidden'`, HTTP 403. New translations in BOTH locales: EN "You do not have
permission to perform this action", AR "لا تملك الإذن للقيام بهذا الإجراء". The response
never enumerates which roles were required (FR-010 no-existence-disclosure; uniform body
regardless of mismatched-vs-missing-role nuance).

**Rationale**: FR-009 requires unauthorized and forbidden to be DISTINCT localized keyed
messages; reusing `AUTHENTICATION_ERROR` would blur 401/403 semantics that clients and
tests rely on. Extending the existing category union + `FALLBACK_TEXT` follows the exact
extension seam 003 established.

**Alternatives considered**:
- *Role-differentiated messages ("requires ADMIN")*: rejected — leaks authorization
  topology (FR-010) and multiplies translation surface for zero user value.

## D7 — Sign-out endpoint: `POST /auth/signout`, protected, revokes only the presented credential

**Decision**: Guarded route (no `@Public()`) with empty body. Handler receives
`@CurrentAuth()` (now including `jti`/`exp`), computes remaining TTL, writes the blocklist
entry via `RevocationRegistryService.revoke(jti, sid, ttlSeconds)`, emits the security
event log line, returns `200 { "signedOut": true }`. Presenting the credential again —
including to `/auth/signout` itself — hits the guard's revocation check ⇒ generic 401
(US3 acceptance scenario 3, double-sign-out case included).

**Rationale**: Success confirmation is machine-consumable state (`signedOut: true`),
not prose, so no success-string i18n surface is needed — FR-009 scope is rejection
messaging, and the constitution's localization mandate targets user-facing exception
messages and validation. Per spec Assumptions, ONLY the presenting access credential is
blocked; the session lineage and its renewal proof remain governed by 003 rotation rules
(a live renewal token can mint a fresh, unrevoked access credential — documented
consequence, accepted for this phase; device-wide logout is a declared future enhancement).

**Alternatives considered**:
- *Localized success message body*: rejected — adds i18n keys for a field no acceptance
  scenario consumes; YAGNI under constitution's complexity-rejection clause.
- *Also revoke lineage renewal record on sign-out*: rejected — exceeds spec scope
  (Assumptions explicitly defer it) and would surprise clients relying on 003 semantics.

## D8 — Acceptance-test surface: non-production ADMIN-only probe route

**Decision**: New `DemoRbacController` inside the non-production-only `DemoModule`:
`GET /api/v1/demo/admin-only` decorated `@Roles('ADMIN')` (controller NOT marked
`@Public`, unlike the existing `DemoController`). Integration tests sign in as seeded
users of all four roles and drive the full matrix against this route; quickstart uses the
same route.

**Rationale**: No business endpoints exist yet in Phase 1 of PLAN.md, but US2's
independent test requires a real restricted capability over real HTTP. The demo module is
already excluded from production builds (`app.module.ts` conditional import), so the probe
cannot widen the production attack surface. Class-level `@Public()` on the existing demo
controller would override method-level `@Roles` (`getAllAndOverride` checks handler first,
then class) — hence a separate controller.

**Alternatives considered**:
- *Test-only dynamic module without any committed route*: rejected — quickstart must be a
  runnable validation guide against a booted app, and Supertest integration suites boot the
  real module graph.
- *Apply @Roles to /auth/me*: rejected — /auth/me is specified as ANY-authenticated;
  restricting it would falsify FR-002's default-open rule.

## D9 — Security-event logging fields (FR-011 clarification)

**Decision**: Structured single-line `Logger` entries, following the codebase's existing
`key=value` style:
- Denials (guard): `event=auth_denied reason=no_credential|invalid_credential|revoked|revocation_check_unavailable path=… credentialId=…|none`
- Forbidden (roles guard): `event=authz_forbidden userId=… role=… requiredCount=N path=…`
- Sign-out: `event=session_revoked userId=… sessionId=… credentialId=… ttlSeconds=…`

Raw credentials/token strings are NEVER logged. Reasons stay server-side; client bodies
remain uniform.

**Rationale**: Satisfies SC-007 (searchable entry with credential identifier, reason,
timestamp — Logger emits ISO timestamps) using the framework logger already pervasive in
`AuthService`; log aggregation ingests stdout lines unchanged. No PII beyond ids already
present in existing logs.

## D10 — AuthContext extension: carry `jti` and `exp` from verified claims

**Decision**: `AuthContext` becomes `{ userId, role, sessionId, jti, exp }`. The guard
populates it after verification + successful revocation lookup; `CurrentAuth` consumers
(e.g., sign-out) read it. No consumer breaking changes — additive fields.

**Rationale**: FR-004 (per-request registry check) needs `jti`; FR-005's TTL computation
needs `exp`. Claims already exist in `VerifiedAccessClaims` — the interface simply stops
discarding them.

## Framework best-practice notes (no open questions)

- **NestJS authorization pattern**: `Reflector` + global guard + metadata decorator is the
  canonical Nest recipe for role-based authorization; `APP_GUARD` ordering is documented
  execution order. Nothing exotic.
- **JWT blocklisting**: denylist-until-expiry is the standard trade-off when immediate
  revocation is required of stateless tokens; scoping the list to short-lived access
  credentials keeps it small — exactly the spec's design.
- **Redis TTL keys**: `SET key value EX ttl` is atomic (write+expiry in one command);
  `CacheService.set(key, value, ttl)` already enforces positive-integer TTL at the
  boundary (Constitution III alignment).
