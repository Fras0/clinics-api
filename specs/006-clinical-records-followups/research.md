# Phase 0 Research: Clinical Records, Prescriptions & Follow-ups

**Feature**: `006-clinical-records-followups` | **Date**: 2026-08-27 | **Spec**: [spec.md](./spec.md)

This document resolves every technical unknown raised by the Technical Context in [plan.md](./plan.md). Each decision records what was chosen, why, and what was rejected.

---

## Decision 1 — Vital signs are eight typed nullable columns, not a JSON blob

**Decision**: Store the eight measurements from FR-005 as eight individually nullable, typed columns on `MedicalRecord`, each carrying a database `CHECK` constraint expressing its plausible clinical range. Integers for `pulseBpm`, `respiratoryRatePerMin`, `systolicMmHg`, `diastolicMmHg`, `oxygenSaturationPct`; `Decimal(4,1)` for `temperatureCelsius`, `Decimal(5,2)` for `weightKg`, and `Decimal(4,1)` for `heightCm`.

**Rationale**: The clarification session closed the vitals set (FR-005b explicitly forbids measurements outside the fixed eight), which removes the only reason to reach for a schemaless column. With a closed set, typed columns give three things a JSON blob cannot: the range validation of FR-005a becomes a database `CHECK` rather than application-only logic, satisfying Constitution II's requirement that integrity be enforced at the database level; individual measurements become directly indexable and aggregatable, which is what Phase 4's `SPEC-042` diagram engine will need to chart a patient's glucose or blood-pressure trend; and Prisma generates precise nullable field types, so Constitution I's strict-mode guarantees extend to every measurement instead of stopping at `Prisma.JsonValue`.

Decimal is chosen over float for temperature and weight because these are compared and displayed to one or two fixed places and float rounding is a known source of spurious "value changed" diffs in amendment history.

**Alternatives considered**:

- **`vitalsJson jsonb`, as PLAN.md's `SPEC-030` sketch suggested.** Rejected because the spec has since closed the measurement set, so the flexibility is unused, while the costs remain: range checks would live only in application code, every reader would need to re-validate shape, and Constitution I would be weakened at the boundary. **This is a deliberate, documented deviation from PLAN.md**, driven by the clarification that fixed the vitals list. The `jsonb` approach remains correct for Phase 4's genuinely open-ended diagram payloads, where the shape really does vary by test type.
- **A separate `VitalSign` row-per-measurement table.** Rejected as over-normalization: the set is closed and small, every measurement belongs to exactly one record, and a join per record would slow the history listing that SC-004 holds to 3 seconds.
- **Storing everything as `Decimal`.** Rejected because a pulse of 72.0 invites meaningless precision and complicates equality comparison in amendment diffs.

---

## Decision 2 — Amendments and addenda are two separate append-only tables

**Decision**: Model FR-007 revisions and FR-007a addenda as two distinct append-only tables, `MedicalRecordRevision` and `MedicalRecordAddendum`, mirroring the `AppointmentEvent` pattern already proven in Phase 2. Neither table is exposed to any update or delete path in application code; both are written through a service whose write method requires a `Prisma.TransactionClient`, so the mutation and its trace commit atomically.

**Rationale**: The two concepts differ in shape and in meaning, and collapsing them loses information. A revision is a *snapshot of superseded content* — it must carry every clinical field as it stood before the edit so SC-005's "replaying history reconstructs every version" is literally achievable. An addendum is *new content appended to a still-current record* — it carries only its own text and never supersedes anything. A single table with a discriminator would leave most columns null for one variant and force every reader to branch, which is the shape Constitution I is meant to discourage.

Requiring a transaction client in the write signature is the specific technique that made Phase 2's history provably complete, and it is reused verbatim: it is impossible to record an amendment without being inside the transaction that performs it.

**Alternatives considered**:

- **One `MedicalRecordEvent` table with a `type` discriminator**, matching `AppointmentEvent` exactly. Tempting for symmetry, rejected because `AppointmentEvent`'s variants share a near-identical shape (status and time transitions) whereas these two do not.
- **PostgreSQL triggers or row-level rules to block UPDATE/DELETE.** Rejected as redundant given no code path issues them, and because triggers are invisible to Prisma's type layer, making the guarantee unverifiable from the application's tests. Append-only-by-construction plus an integration test asserting no mutation path is the same guarantee with better visibility.
- **Temporal/system-versioned tables.** Rejected: no first-class PostgreSQL support, and the extension-based options exceed what two small tables need.

---

## Decision 3 — Due reminders use `@nestjs/schedule` over a durable outbox with database-enforced at-most-once

**Decision**: Add `@nestjs/schedule` as a new runtime dependency. Persist every emitted notification as a row in a `FollowUpNotification` outbox table. A cron job running every 5 minutes calls a plain, injectable, `now`-parameterized method — `FollowUpReminderService.emitDueReminders(now: Date)` — which finds pending follow-ups whose lead time has arrived and inserts `DUE_REMINDER` rows. At-most-once delivery (FR-031b) is enforced by a **partial unique index** on `(followUpId)` restricted to `type = 'DUE_REMINDER'`, not by application checks.

**Rationale**: FR-031a requires an emission triggered by the passage of time rather than by a request, which the codebase has no existing mechanism for — the survey confirmed neither `@nestjs/schedule` nor `@nestjs/event-emitter` is present. `@nestjs/schedule` is the first-party NestJS option, needs no broker, and fits the single-process deployment the roadmap describes through Phase 6.

Two design details matter more than the scheduler choice. First, the cron decorator is attached to a thin wrapper whose only job is to call `emitDueReminders(new Date())`; all logic lives in the parameterized method. This makes SC-012 testable by advancing a supplied clock rather than waiting on wall time, which keeps the integration suite deterministic — the same reason Phase 2 extracted `appointment-policy.ts` as a pure module. Second, the partial unique index means at-most-once survives concurrent scans, a restarted process, or an accidental double-registration of the cron. FR-031b's "returns to PENDING after its reminder was already emitted emits nothing further" then requires no bookkeeping flag at all: the insert simply conflicts and is swallowed. Constitution II is satisfied because the database, not the application, is the arbiter — exactly the reasoning that put the partial unique index behind Phase 2's single-occupancy guarantee.

The outbox table also directly satisfies FR-031c and leaves Phase 4 or a later notification feature with only a delivery worker to write.

**Alternatives considered**:

- **Computing due reminders lazily when the pending queue is read.** Rejected outright: it makes emission depend on someone happening to look, so a quiet weekend silently skips reminders, and it cannot satisfy "emitted a lead time before the recommended date" in any verifiable way.
- **A Redis-backed delayed queue (BullMQ or similar).** Rejected as premature: it adds a dependency and a worker topology for a job that scans a small indexed table every few minutes, and Constitution II forbids Redis holding anything of record — the notification row must be in PostgreSQL regardless, so the queue would be pure overhead.
- **A `reminderEmittedAt` timestamp column checked before insert.** Rejected because check-then-insert races under concurrent scans; the partial unique index gives the same information as a derived fact and is race-proof.
- **PostgreSQL `pg_cron`.** Rejected: pushes business logic into the database where it escapes the TypeScript type system and the Jest suite entirely.

---

## Decision 4 — One-directional module dependency, with follow-ups queried through Prisma rather than through `AppointmentsService`

**Decision**: `FollowUpsModule` exports a narrow `FollowUpLinkService` whose `releaseForCancelledAppointment(tx, appointmentId)` method reverts a linked follow-up to `PENDING`. `AppointmentsModule` imports `FollowUpsModule` and calls that method inside its existing cancellation transaction. `FollowUpsModule` does **not** import `AppointmentsModule`; where it needs appointment facts (patient, doctor, clinic, status) it reads them through `PrismaService` directly.

**Rationale**: FR-029 creates a genuine bidirectional need — appointments must notify follow-ups on cancellation, and follow-ups must validate appointment ownership when linking — which is the classic setup for a circular module dependency. Breaking it by having the lower-level module read Prisma directly is both the simplest resolution and consistent with how this codebase already works: the survey found no repository layer, and `MedicalRecordsService` will likewise read appointments through Prisma rather than through `AppointmentsService`. Prisma is the shared data layer; module boundaries organize behavior, not table access.

Doing the release inside the caller's transaction is what makes FR-029 atomic — a cancellation can never commit while leaving a follow-up stranded in `SCHEDULED` pointing at a dead appointment. This is why the method takes a `Prisma.TransactionClient` as its first parameter, the same signature discipline `AppointmentHistoryService.record` established.

**Alternatives considered**:

- **`@nestjs/event-emitter` with an `appointment.cancelled` event.** Rejected because the in-process emitter is synchronous but sits outside the transaction boundary in a way that is easy to get subtly wrong, and a listener that throws would either be swallowed or would fail the request from a distance. FR-029 is an invariant, not a notification, and invariants belong in the transaction.
- **`forwardRef()` between the two modules.** Rejected: it makes the cycle work rather than removing it, and circular module graphs make initialization order fragile and testing awkward.
- **Putting follow-up release logic inside `AppointmentsService`.** Rejected as a boundary violation — appointments would own follow-up state transitions and their validation rules, which belong with the follow-up state machine of FR-025.

---

## Decision 5 — Clinical access auditing via a dedicated interceptor with a request-scoped subject, failing closed

**Decision**: Implement FR-034 as a `ClinicalAccessAuditInterceptor` applied through an explicit `@AuditsClinicalAccess(resource)` method decorator on clinical read endpoints. The interceptor records exactly one entry after the handler settles, for both success and failure. The subject patient is resolved from the route's `patientId` parameter when present; otherwise the service stashes it on the request via a small `ClinicalAuditContext` provider once it resolves the target record. A write failure on the audit insert fails the request closed with a 503.

**Rationale**: SC-011 demands *exactly one* entry per auditable access, including refused ones. Scattering manual `audit.record(...)` calls across services cannot deliver that: the refusal paths are exactly the paths that throw, and it takes one forgotten `try/finally` to silently lose the entry that a breach inquiry would need. An interceptor sees both outcomes of every decorated handler by construction, so completeness follows from the wiring rather than from discipline.

The decorator is explicit rather than globally applied so that non-clinical endpoints — the receptionist's non-clinical view under FR-011, and everything in Phases 1 and 2 — are not swept in. The request-stashed subject handles the case where the patient is unknown until the service loads the record, as with reading a prescription by its own id; when the handler fails before resolution the entry is written with a null subject and the requested resource identifier, which still records that an attempt occurred.

Failing closed on audit-write failure matches the posture already set in Phase 2 by `BookingUnavailableError` (FR-032): when a guarantee cannot be upheld, refuse rather than proceed unguaranteed. For clinical confidentiality the argument is stronger than for booking — an unlogged read of another patient's record is precisely what the audit exists to prevent.

Excluding patient self-reads is applied inside the interceptor as a single predicate (`auth.userId === subjectPatientUserId && outcome === granted`), keeping the FR-034 exception in one place.

**Alternatives considered**:

- **A globally-bound interceptor.** Rejected: it would audit health checks, authentication, and appointment reads, burying clinical accesses in noise and contradicting the deliberately narrow scope of FR-034.
- **Manual `record()` calls in each service method.** Rejected as described — cannot guarantee coverage of refusal paths, which is the half that matters.
- **Prisma middleware / client extension on read queries.** Rejected because it audits *queries* rather than *accesses*: one history page issues several queries, which would produce several entries and break SC-011's "exactly one", and it has no access to the authenticated requester or the HTTP outcome.
- **Best-effort logging that never fails the request.** Rejected for the fail-closed reason above; recorded here because it is the conventional choice and the tradeoff is real — this feature accepts a small availability cost for a compliance guarantee.

---

## Decision 6 — Late entries use a single-use administrator authorization grant

**Decision**: Model FR-002a/FR-002b with a `MedicalRecordLateEntryGrant` table keyed uniquely on `appointmentId`, created by an administrator and consumed by the doctor's subsequent create. The resulting `MedicalRecord` stores `lateEntry: boolean`, `lateEntryGrantId`, and its true `createdAt` alongside the appointment's visit date.

**Rationale**: FR-002 keeps authorship with the assigned doctor while FR-002a requires administrator authorization past the deadline — so authorization and authorship must be separable, which rules out simply letting an administrator create the record. A grant row expresses precisely this: the administrator vouches, the doctor still writes.

Making the grant single-use and unique per appointment prevents a standing exemption from being issued once and reused, and it means the audit question "who authorized this late entry, and when" is answerable from a row rather than from log archaeology. Marking the record itself (rather than deriving lateness by comparing `createdAt` to the visit) is deliberate: FR-002b says *permanently* marked, and a derived flag would silently change meaning if the configured deadline were later adjusted.

**Alternatives considered**:

- **A boolean `force: true` flag on the create request, gated on the caller being an administrator.** Rejected because it collapses authorship into authorization — the administrator would have to be the one submitting clinical content they did not observe.
- **Deriving the late-entry marker from `createdAt` minus the appointment end.** Rejected per FR-002b's permanence requirement, as above.
- **No grant at all; allow late creation but always mark it.** This was option D in clarification and was not selected; the grant implements the chosen option B.

---

## Decision 7 — "Treating doctor" is an indexed `EXISTS` check, evaluated per request

**Decision**: Implement FR-009's permission as an `EXISTS` query against `Appointment` for a non-cancelled appointment pairing the requesting doctor with the subject patient, supported by a composite index on `(patientId, doctorId, status)`. No denormalized relationship table.

**Rationale**: The Assumptions section defines a treating doctor exactly as "at least one non-cancelled appointment with that patient", which is already a fact the appointments table holds. Deriving it keeps a single source of truth: a denormalized care-team table would need maintaining on every booking and cancellation and could drift out of agreement with the appointments it summarizes — and a drift here is an authorization bug, the most expensive kind in this feature.

An `EXISTS` with a covering index terminates on the first matching row and costs well under the 3-second budget SC-004 sets for the whole page. The check runs once per request and gates the entire history read.

**Alternatives considered**:

- **A materialized `PatientCareTeam` table.** Rejected for the drift risk above; revisit only if profiling shows the `EXISTS` is hot, which is implausible at the stated scale.
- **Caching the predicate in Redis.** Rejected: caching authorization decisions means a revoked relationship stays honored until the TTL expires, and Constitution II keeps Redis out of anything of record.

---

## Decision 8 — Unauthorized clinical reads answer 404, matching Phase 2

**Decision**: Every non-disclosure requirement in this feature (FR-012, FR-019, and the "without revealing whether it exists" clauses) is implemented as a `404 Not Found` carrying a localized not-found message, never a `403 Forbidden`. Role-level refusals that disclose nothing about a specific record — a receptionist attempting to dismiss a follow-up under FR-030, a patient attempting a doctor substitution under FR-028b — remain `403`.

**Rationale**: This is the distinction Phase 2 already drew and tested: `appointment-access.ts` returns 404 for out-of-scope reads while `ForbiddenAccessError` covers role denials. Answering 403 for a record that exists but is not yours confirms its existence, which is the exact leak FR-012 forbids. Keeping the same rule means the two phases behave identically under the same threat and the existing tests remain a valid reference.

The dividing line is whether the refusal reveals anything about a specific patient's data. "You are a receptionist and receptionists never dismiss follow-ups" reveals nothing, so 403 is both safe and more useful.

**Alternatives considered**:

- **Uniform 403 everywhere.** Rejected: leaks existence, contradicts FR-012.
- **Uniform 404 everywhere.** Rejected: turns straightforward role misconfigurations into confusing "not found" responses for staff, with no confidentiality gain.

---

## Decision 9 — Prescription atomicity via a single nested-write transaction

**Decision**: Create a prescription and all of its items in one `runInTransaction` call using Prisma's nested `create` on the items relation, with the whole DTO — including the item array — validated by the global `I18nValidationPipe` before the service is entered.

**Rationale**: FR-017 and SC-006 require that a rejected prescription leave *no* orphaned items. Two mechanisms combine to guarantee it. Validation at the boundary (Constitution III) means a malformed item array never reaches the database at all, which covers every case in SC-006's "all invalid-input cases". The transaction covers the remainder — a database-level failure partway through — and Constitution II requires it for any multi-row write regardless. `@ValidateNested({ each: true })` with `@Type(() => PrescriptionItemDto)` and `@ArrayMinSize(1)` expresses the zero-items rejection declaratively.

**Alternatives considered**:

- **Creating the prescription, then items in a loop.** Rejected: multi-statement without a transaction is exactly the orphan risk SC-006 forbids.
- **Storing items as a JSON column on the prescription.** Rejected: items are queried and displayed individually and Phase 4 may reference them; Constitution II prefers relational structure for anything with identity.

---

## Decision 10 — Four new configuration values, validated by the existing Zod schema

**Decision**: Extend `src/config/env.schema.ts` with four coerced, defaulted variables, following the naming and defaulting style of the existing `APPOINTMENT_*` entries:

| Variable | Default | Requirement |
|---|---|---|
| `MEDICAL_RECORD_CREATION_DEADLINE_HOURS` | 72 | FR-002a |
| `MEDICAL_RECORD_AMENDMENT_WINDOW_HOURS` | 24 | FR-006 |
| `FOLLOW_UP_REMINDER_LEAD_DAYS` | 7 | FR-031a |
| `CLINICAL_AUDIT_RETENTION_YEARS` | 7 | FR-035 |

**Rationale**: Every one of these is described in the spec as "configurable per deployment", and the codebase already has exactly one way to express that — a Zod-validated environment variable surfaced through `ApplicationConfiguration` and injected via `APP_CONFIG`. Following it means the aggregate startup validation that Phase 0 built reports a bad value at boot rather than at first use.

`CLINICAL_AUDIT_RETENTION_YEARS` configures the retention boundary only. FR-035 says entries *may* be purged after it; the purge job itself is deliberately left out of this feature's scope, since nothing can age out for seven years and the operational shape of archival is better decided alongside the Phase 6 deployment work. The value is recorded now so the contract is fixed.

**Alternatives considered**:

- **A database-backed settings table.** Rejected: no precedent in the codebase, and it would move configuration out of the startup validation gate.
- **Hardcoded constants.** Rejected — the spec calls all four configurable.

---

## Cross-cutting confirmations

These needed no decision but were verified against the codebase during research, since the plan depends on them:

- **`Page<T>` and `PaginationQueryDto` are reusable as-is** for medical history (FR-013) and the pending follow-up queue. The existing DTO already rejects over-cap page sizes rather than clamping, which is what FR-013 requires.
- **The `LocalizedDomainError` contract** (`i18nKey` + `httpStatus` + `errorCategory`) is consumed generically by `HttpExceptionFilter`, so the three new `errors.ts` files need no filter changes. `SERVICE_UNAVAILABLE` already exists as a category, which the fail-closed audit path in Decision 5 reuses.
- **`test/unit/i18n-parity.spec.ts` already fails the build on any EN/AR gap**, so Constitution V is enforced for new keys automatically with no new test infrastructure.
- **`clinic-time.ts` is the single luxon boundary** and exposes what FR-033 needs; the deadline and lead-time arithmetic in this feature is duration-based rather than calendar-based, so it needs no new timezone primitives beyond formatting.
