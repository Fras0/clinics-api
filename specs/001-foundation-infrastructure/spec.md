# Feature Specification: Phase 0 — Foundation & Infrastructure

**Feature Branch**: `001-foundation-infrastructure`

**Created**: 2026-08-24

**Status**: Draft

**Input**: User description: "Read @PLAN.md and make specification for the PHASE 0: FOUNDATION & INFRASTRUCTURE ONLY." (Covers all Phase 0 micro-specs SPEC-001, SPEC-002, SPEC-003: application bootstrap with validated configuration and relational persistence; shared caching and distributed locking layer; global bilingual error handling.)

## Clarifications

### Session 2026-08-24

- Q: When a backing dependency is unreachable, should the health endpoint report a single unhealthy state or distinguish degraded from unhealthy? → A: Exactly three overall states — healthy (all dependencies reachable), degraded (cache/lock store unreachable, database fine), unhealthy (relational database unreachable); degraded responses use a success status code, unhealthy uses a failure status code.
- Q: When acquiring a lock that is currently held by another holder, should the attempt fail immediately or wait up to a caller-specified budget before failing? → A: Fail immediately (pure try-lock); there is no waiting or wait-budget concept in the lock contract.
- Q: Should Phase 0 include a formal structured-logging baseline with per-request correlation? → A: No — default built-in framework logging only; structured logging and correlation identifiers are deferred to planning and later phases.
- Q: Should the service apply pending database migrations automatically at startup, or only via an explicit developer/operator command? → A: Explicit command only — the service never creates or alters schema automatically at startup, in any environment.
- Q: Should the health endpoint be served at an un-versioned root path or inside the versioned URL namespace? → A: Un-versioned stable root path (e.g., /health); FR-003's version rule applies to business endpoints only, keeping probe/load-balancer configuration stable across future API version changes.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Verified Application Startup & Health Visibility (Priority: P1)

A platform engineer starts the backend service for the first time. The system validates its entire runtime configuration before accepting traffic: if any required setting is missing or invalid, startup aborts immediately with a single, readable report naming every offending setting. Once running, anyone (engineer, load balancer, or monitoring probe) can call a health endpoint that reports overall service status plus the live connectivity state of each backing dependency (specifically the relational database), without needing credentials.

**Why this priority**: Nothing else in any later phase can be built or demonstrated until the service starts reliably, fails loudly on misconfiguration, and exposes observable health. This is the smallest standalone slice of deployable value.

**Independent Test**: Can be fully tested by starting the service with a deliberately broken configuration (expect fast failure naming each bad setting), then starting it correctly and calling the health endpoint (expect success with per-dependency status). Delivers confidence that deployments are verifiable.

**Acceptance Scenarios**:

1. **Given** required configuration is absent, **When** the service is started, **Then** startup aborts within seconds and the failure output names every missing or invalid setting (not just the first one).
2. **Given** valid configuration and a reachable database, **When** an unauthenticated health request is made, **Then** the response reports the service as healthy and the database as connected.
3. **Given** the database becomes unreachable after startup, **When** a health request is made, **Then** the response reports unhealthy status with the failing component identified.
4. **Given** valid configuration, **When** the service shuts down gracefully, **Then** all open connections are released cleanly without errors in shutdown logs.
5. **Given** the database is reachable but the cache/lock backing store is not, **When** a health request is made, **Then** the response reports degraded overall status (success status code) with the failing component identified.

---

### User Story 2 - Persistence Foundation Ready for Domain Features (Priority: P2)

A backend developer needs to add the first domain tables (users, appointments — later phases). They define the data model as a versioned, ordered migration that is committed alongside code, apply it to a fresh environment with one command, and the application manages database connections automatically: pooling on demand, recovery after transient loss, clean release on shutdown.

**Why this priority**: Every domain feature in Phases 2–5 depends on a trustworthy, migration-managed relational foundation; without it no persistent feature can be built, but it delivers value only once Story 1's verified startup exists.

**Independent Test**: Can be fully tested by applying all migrations to an empty disposable database, restarting the service against it, and verifying connectivity and repeatable idempotent migration runs. Delivers a ready-to-extend persistence base.

**Acceptance Scenarios**:

1. **Given** an empty database, **When** migrations are applied twice in sequence, **Then** the first run creates all objects and the second run changes nothing (idempotent) without errors.
2. **Given** the service is running, **When** the database connection drops and recovers transiently, **When** normal operations resume, **Then** subsequent requests succeed without a service restart.
3. **Given** a schema change is needed, **When** a developer adds a new ordered migration and applies it, **Then** existing data in unaffected tables is preserved.

---

### User Story 3 - Uniform, Bilingual Error Responses (Priority: P2)

An API client (web or mobile frontend) submits an invalid request — malformed payload, failed field validation, unknown route, or an unexpected server fault. In every case the client receives one consistent error envelope: status code, human-readable message, error category, timestamp, and request path. When the client declares Arabic as its preferred language, every message arrives in Arabic; English is the default otherwise. No raw internal details (stack traces, engine errors) ever reach clients.

**Why this priority**: The constitution mandates localization-first from day one; retrofitting message keying after business features ship is costly. Error contract uniformity must exist before the first real endpoint consumers arrive, making this co-priority with persistence.

**Independent Test**: Can be fully tested by sending deliberately invalid requests with different language preference headers and asserting envelope shape and message language. Delivers a stable client-facing error contract.

**Acceptance Scenarios**:

1. **Given** a request with invalid field values, **When** processed, **Then** the response uses the standard error envelope and every field-level validation message is localized to the requested language.
2. **Given** a request declaring Arabic (`Accept-Language: ar`), **When** validation fails, **Then** all messages are returned in Arabic; the same request defaulting to English returns English messages.
3. **Given** a request to a non-existent route, **When** processed, **Then** the response uses the same error envelope with a localized generic message.
4. **Given** an unexpected internal fault during request processing, **When** handled, **Then** the client receives the standard envelope with a generic localized message and no stack trace or internal detail leakage.
5. **Given** a request body that is not parseable, **When** processed, **Then** the rejection uses the same envelope with a localized message.
6. **Given** an unsupported language preference, **When** any error occurs, **Then** messages fall back to English rather than failing.

---

### User Story 4 - Shared Ephemeral Cache & Distributed Lock Services (Priority: P3)

Any backend module (later: slot booking, dashboards, token blocklists) needs short-lived storage with automatic expiry and a way to guarantee that only one process at a time enters a critical section across multiple service instances. Developers use two shared services: one offering store/retrieve/delete/expiry/atomic-increment operations on ephemeral values, and one offering acquire/release of named locks that auto-expire to prevent permanent deadlock.

**Why this priority**: Required by correctness-critical concurrency in Phase 2 (double-booking prevention) but not blocking Stories 1–3; it can be built and proven independently with its own tests.

**Independent Test**: Can be fully tested by exercising store/retrieve/expiry cycles and by simulating many simultaneous lock contenders where exactly one wins. Delivers reusable infrastructure primitives without touching business logic.

**Acceptance Scenarios**:

1. **Given** a stored ephemeral value with an expiry period, **When** the expiry elapses, **Then** retrieval returns "absent" without manual cleanup.
2. **Given** a counter value, **When** increments are issued concurrently, **Then** the final value equals the exact number of increments (no lost updates).
3. **Given** a free named lock, **When** ten processes attempt acquisition simultaneously, **Then** exactly one succeeds and the other nine receive an explicit, immediate "not acquired" outcome.
4. **Given** a lock holder that crashes without releasing, **When** the lock time-to-live elapses, **Then** another process can acquire the same lock (no permanent deadlock).
5. **Given** a held lock, **When** a non-owner attempts release, **Then** the release fails and the original owner retains the lock.
6. **Given** the cache/lock backing store is unreachable, **When** operations are attempted, **Then** callers receive explicit failures (the service neither crashes nor silently pretends success) and health reporting identifies the affected component.

---

### Edge Cases

- What happens when only *some* configuration values are invalid? Startup MUST fail once, listing ALL problems together — not fail repeatedly one item per attempt.
- What happens when the health endpoint itself is queried while the database is down? It must still respond (with unhealthy status), never hang indefinitely; dependency probes have bounded timeouts.
- What happens when a language header contains a malformed or unsupported locale tag? Fall back to English; never reject the request solely due to locale parsing.
- What happens when two processes issue competing lock requests? The loser receives an immediate, explicit failure result it can translate into a user-facing conflict; contenders never block waiting for one another or silently proceed.
- What happens when a cached value is written with zero/negative expiry? Treated as invalid usage — rejected at the boundary rather than storing a value that lives forever or instantly vanishes ambiguously.
- What happens when an error occurs while producing an error response (e.g., translation key missing)? A minimal fallback envelope in English is still emitted; missing keys are caught by build/test gates (see FR-017), never shown to users as raw keys in production traffic.
- What happens on graceful shutdown while requests are in flight? In-flight requests complete or are cleanly terminated within a bounded drain window; connections close afterward.

## Requirements *(mandatory)*

### Functional Requirements

**Configuration & Bootstrap**

- **FR-001**: System MUST validate ALL required runtime settings at startup and MUST refuse to start if any are missing or invalid, reporting every problem in a single actionable summary.
- **FR-002**: System MUST support distinct runtime environments (at minimum development, test, production) selected via configuration, with environment-specific defaults documented.
- **FR-003**: System MUST serve HTTP on a configurable network port with a documented default, expose business endpoints under a versioned URL namespace, and serve infrastructure probe endpoints such as health at a stable un-versioned root path.
- **FR-004**: System MUST organize source into clear module boundaries separating shared cross-cutting concerns from feature modules, so later phases add features without modifying bootstrap code.

**Health & Observability**

- **FR-005**: System MUST provide an unauthenticated health endpoint returning overall status plus individual live connectivity status for the database dependency.
- **FR-006**: Health responses MUST reflect dependency state at request time, respond within bounded time even when dependencies are unresponsive. Overall status MUST be exactly one of: healthy (all dependencies reachable), degraded (cache/lock store unreachable while the database remains reachable), or unhealthy (database unreachable); healthy and degraded responses use a success status code, unhealthy uses an appropriate failure status code.

**Relational Persistence**

- **FR-007**: All persistent state MUST reside in the relational database; schema structure MUST be defined and changed exclusively through ordered, versioned migrations committed with the codebase.
- **FR-008**: Applying the full migration set to an empty database MUST produce a complete working schema; re-applying MUST be safe (idempotent).
- **FR-009**: System MUST manage database connections automatically: establish on startup, pool for reuse, recover transparently from transient loss, and release all connections on graceful shutdown.
- **FR-010**: Multi-step writes MUST execute atomically so partial failures leave no half-applied state.
- **FR-022**: Schema migrations MUST be applied only through an explicit, documented command run by a developer or operator; the application MUST NOT create or alter schema automatically during startup in any environment.

**Ephemeral Cache & Distributed Locks**

- **FR-011**: System MUST provide a shared cache capability exposing set, get, delete, expire, and atomic increment operations on keyed ephemeral values, available uniformly to all modules.
- **FR-012**: Cached entries MUST support optional time-to-live expiry after which values become unretrievable without manual deletion.
- **FR-013**: System MUST provide a distributed lock capability: acquiring a named lock MUST succeed for exactly one holder at a time across concurrent contenders. An acquisition attempt against a held lock MUST return an explicit not-acquired result immediately (no blocking or waiting), and locks MUST auto-expire to prevent permanent deadlock.
- **FR-014**: Lock release MUST succeed only for the current holder; expired or foreign release attempts MUST fail explicitly.
- **FR-015**: Cache/lock operation failures (including backing-store unavailability) MUST surface as explicit failures to callers — the system MUST NOT silently proceed as if the operation succeeded, and MUST NOT crash the whole service.

**Localization & Uniform Errors**

- **FR-016**: Every user-facing message (validation errors, business exceptions, generic faults) MUST be defined as a message key resolved from maintained catalogs; hardcoded display strings in logic are prohibited.
- **FR-017**: Message catalogs MUST be maintained for English AND Arabic with full key parity; a key present in one locale but missing in the other MUST fail the automated verification gate.
- **FR-018**: Message language MUST be resolved per request from standard language headers, defaulting to English; malformed or unsupported preferences fall back to English without rejecting the request.
- **FR-019**: ALL error responses — validation failures, known business exceptions, unknown routes, and unexpected internal faults — MUST share one structured envelope containing: status code, localized message, error category, timestamp, and request path.
- **FR-020**: Input validation MUST occur at the API boundary; invalid or unparseable input MUST be rejected before reaching business logic, with field-level messages drawn from the localized catalogs.
- **FR-021**: Unexpected internal faults MUST produce the standard envelope with a generic localized message; internal diagnostics (stack traces, engine errors) MUST NOT appear in any client-facing response.

### Key Entities *(include if feature involves data)*

- **ApplicationConfiguration**: The validated snapshot of runtime settings (environment identity, listen port, database location, cache/lock store location); exists only as a verified whole — never partially valid.
- **HealthReport**: Overall service status plus per-dependency component statuses (database; cache/lock store), each independently reportable. Overall status is healthy, degraded (cache/lock store down), or unhealthy (database down).
- **MigrationDefinition**: An ordered, versioned description of one schema change; applied exactly once per database, forming a replayable history from empty to current.
- **CacheEntry**: A keyed ephemeral value with optional expiry; owned by no specific module.
- **DistributedLock**: A named mutual-exclusion token with holder identity and automatic expiry; guarantees at-most-one holder across all service instances.
- **MessageCatalog**: Per-locale (English, Arabic) collection of message keys and translations with enforced parity.
- **ErrorResponse**: The single standardized error envelope shape (status, localized message, category, timestamp, path) used for every failure.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Starting the service with any missing or invalid required setting aborts within 10 seconds, and the failure report names 100% of offending settings in one pass.
- **SC-002**: An experienced developer starting from a fresh checkout reaches a running, health-verified service using only documented commands in under 15 minutes.
- **SC-003**: The health endpoint responds within 500 milliseconds at the 95th percentile under normal conditions, and correctly reflects degraded or unhealthy status — matching the failed dependency's criticality — within 5 seconds of a backing dependency becoming unreachable.
- **SC-004**: With 10 or more simultaneous contenders for one free distributed lock, exactly 1 acquisition succeeds and all others receive explicit failure results immediately — verified by automated test.
- **SC-005**: 100% of tested error scenarios return the standard envelope; identical failing requests made under English vs. Arabic preference return fully corresponding messages in each language with zero untranslated fragments.
- **SC-006**: The complete automated verification suite (unit + integration tests run against real disposable backing stores, per constitution) completes in under 10 minutes in a continuous-integration-like environment.
- **SC-007**: A localization audit finds zero hardcoded user-facing strings in delivered code — every client-visible message traces to a catalog key present in both English and Arabic.
- **SC-008**: Applying migrations twice consecutively to the same database produces zero errors and zero unintended changes.

## Assumptions

- **Deployment shape**: One deployable modular service ("modular monolith") serves Phases 0–6; microservice extraction is out of scope.
- **Backing stores provisioned externally**: The relational database and the cache/lock store are provided by the runtime environment via configuration; integration tests provision their own short-lived real instances (constitution mandates real infrastructure, never engine mocks).
- **Locales fixed**: English and Arabic are the only supported languages for v1; adding a locale later means adding a catalog, not changing behavior.
- **Versioned URL namespace**: Business endpoints live under a versioned prefix (e.g., `/api/v1/...`); concrete versioning policy is finalized during planning. Infrastructure probe endpoints (health) are exempt and served at an un-versioned stable root path.
- **No authentication in this phase**: The health endpoint is intentionally public; authentication, users, and roles arrive in Phase 1. No business tables beyond what health verification requires.
- **Secrets out-of-band**: Credentials are injected via environment; committing secrets is prohibited.
- **Scope boundaries (from PLAN.md)**: Excluded — authentication/user domains (Phase 1), appointment/session caching logic (Phase 2+), frontend language-toggle UI, file storage, dashboards, Swagger/throttling/container hardening (Phase 6), structured logging/correlation baseline (deferred to planning and later observability work).
- **Logging posture**: Phase 0 relies solely on the framework's built-in leveled console logging (e.g., for verifying clean startup/shutdown); no structured log format or per-request correlation identifier is required in this phase.
- **Governance constraint**: The project constitution normatively fixes the technology stack (framework, ORM/database, cache engine, i18n mechanism, test tooling); technology selection is therefore settled governance input for `/speckit.plan`, not an open question in this specification.
