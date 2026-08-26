# Phase 0 Research: Clinic Scheduling & Appointment Engine

**Feature**: `005-appointment-scheduling-engine` | **Date**: 2026-08-25

All Technical Context unknowns are resolved below. No `NEEDS CLARIFICATION` markers remain.

---

## Decision 1 — Single occupancy is enforced by a PostgreSQL partial unique index, with a Redis try-lock in front

**Decision**: Create `Appointment` with a hand-written index in the migration:

```sql
CREATE UNIQUE INDEX "appointment_active_doctor_slot_key"
  ON "Appointment" ("doctorId", "startsAt")
  WHERE "status" IN ('SCHEDULED', 'IN_PROGRESS');
```

Booking flow: acquire a Redis try-lock on `appointment:doctor:{doctorId}:slot:{startsAtIso}` with a 5 s TTL, then inside a single Prisma transaction re-validate availability and insert the appointment plus its history entry. Release the lock in a `finally`. A unique-violation (`P2002`) surfacing despite the lock is caught and mapped to the same localized conflict error as a lock miss.

**Rationale**: Constitution II demands that concurrency guarantees be enforced at the database level. The partial predicate is what makes correctness and FR-018/SC-006 coexist: only `SCHEDULED` and `IN_PROGRESS` rows occupy a slot, so cancelling genuinely frees it for rebooking while two live appointments can never share a doctor-instant. The lock is deliberately a second-class citizen — it exists so 9 of 10 racing callers get a fast, localized `appointments.slot_already_booked` instead of a database error, and its absence degrades experience, never correctness. The existing `DistributedLockService.acquire` is already try-lock-only with no retry, which is precisely the desired semantics: losers fail immediately rather than queueing.

**Alternatives considered**:
- *Application-level "check then insert"*: rejected outright — this is the double-booking bug the spec exists to prevent, and Constitution II forbids it.
- *`SERIALIZABLE` transaction isolation*: correct, but converts contention into retry storms and serialization failures that would have to be translated into user-facing conflicts anyway, with worse latency under the SC-001 trial.
- *`EXCLUDE USING gist` over a `tstzrange`*: strictly more general and would handle variable-length appointments, but requires the `btree_gist` extension and buys nothing while FR/assumptions fix all consultations to aligned equal-length slots. Revisit if variable-duration appointments enter scope.
- *Redis lock alone*: rejected — a lock expiry, eviction, or Redis restart would permit a double-booking, and no database constraint would stop it.

---

## Decision 2 — Availability is computed on read, never materialized

**Decision**: `Bookable Slot` stays a computed value object (as the spec already says). `GET /doctors/:doctorId/available-slots` loads the day's working windows, the doctor's time-off rows, and the doctor's active appointments **across all clinics**, then subtracts in a pure function `generateSlots()`.

**Rationale**: A materialized slot table would need to be regenerated on every schedule edit, time-off declaration, booking, cancellation, and reschedule — five invalidation paths, each a chance to serve a stale slot and violate SC-002. Computing from three indexed queries is comfortably inside the 3 s budget at this scale (a doctor's day is dozens of rows), and it makes FR-008 fall out naturally: querying the doctor's appointments without filtering by clinic means cross-clinic commitments are excluded automatically.

**Alternatives considered**:
- *Materialized slot rows*: rejected for the invalidation surface above; also inflates write amplification on every booking.
- *Redis-cached slot lists*: rejected for now. It adds a staleness window directly against SC-002's "no returned slot is ever unbookable" and is unnecessary at this scale. PLAN.md's Phase 5 dashboards are the right place for caching, where the data is aggregate and tolerant of a short TTL.

---

## Decision 3 — Clinic-local time via stored minute offsets plus `luxon` for IANA arithmetic

**Decision**: Store `Clinic.timezone` as an IANA identifier (e.g. `Africa/Cairo`), store `DoctorWorkingWindow.startMinute` / `endMinute` as integer minutes from local midnight with a `Weekday` enum, and store every instant (`Appointment.startsAt`, `endsAt`, time-off bounds) as `timestamptz`. Convert between the two representations in one place, `src/common/time/clinic-time.ts`, backed by `luxon`. Add `luxon` and `@types/luxon`.

**Rationale**: Wall-clock recurrence ("every Monday 09:00 local") and absolute instants are genuinely different types, and conflating them is the classic scheduling bug: a fixed UTC offset silently shifts a doctor's morning by an hour when DST changes. Minutes-from-midnight makes the alignment and divisibility checks in FR-014 pure integer arithmetic, and keeping instants in `timestamptz` lets PostgreSQL handle range queries and the unique index without timezone semantics leaking into the schema. Isolating the library behind one module keeps the surface swappable if `Temporal` ships unflagged later.

**Alternatives considered**:
- *Store local wall-clock strings without a timezone*: rejected — makes correct ordering and range queries impossible, and FR-031 explicitly requires unambiguous returned times.
- *Hand-rolled `Intl.DateTimeFormat` offset probing*: dependency-free but subtle exactly where correctness matters (the two ambiguous/nonexistent local hours per year), and would need more test scaffolding than the library it avoids. Recorded in the plan's Complexity Tracking.
- *One global timezone for the whole deployment*: contradicts the per-clinic timezone the spec's Clinic entity already carries.

---

## Decision 4 — The lifecycle lives in a pure, exhaustive transition table

**Decision**: Express FR-017 as a single typed constant in `appointment-transitions.ts`:

```ts
export const ALLOWED_TRANSITIONS: Readonly<Record<AppointmentStatus, readonly AppointmentStatus[]>> = {
  SCHEDULED:   ['IN_PROGRESS', 'CANCELLED', 'NO_SHOW'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED:   [],
  CANCELLED:   [],
  NO_SHOW:     [],
};
```

Every state change — booking excepted — routes through one `assertTransition(from, to)` guard. Role permission (FR-019/022), the patient cutoff (FR-021), and the no-show timing rule (FR-023) are separate predicates checked alongside it, never folded into the table.

**Rationale**: `Record<AppointmentStatus, ...>` makes a forgotten status a compile error rather than a runtime fallthrough, which is Constitution I doing real work. Because the table is data and pure, the unit spec can assert all 25 ordered pairs mechanically, giving SC-004's "0% of disallowed transitions succeed" a literal test. Keeping authorization out of the table avoids the common tangle where "who may" and "what may follow" become one unreadable condition.

**Alternatives considered**:
- *`switch` statements per endpoint*: rejected — duplicates the matrix across four handlers and drifts.
- *A state-machine library (XState and similar)*: rejected as overkill for four legal edges; the dependency would exceed the logic it models.

---

## Decision 5 — Immutable history written in the same transaction as the change

**Decision**: Every mutation inserts an `AppointmentEvent` row inside the same `PrismaService.runInTransaction` block as the appointment write. No `UPDATE`/`DELETE` code path exists for events, and no endpoint exposes one. Events carry the actor, event type, previous and next status, previous and next start instants, and an optional reason.

**Rationale**: FR-028's "immutable" and SC-007's "exactly one history entry per change" are only true if the write is atomic with the change — a separate insert after commit can be lost, and an event emitted before commit can describe a change that rolled back. Sharing the transaction is also what Constitution II requires of multi-row writes. Appointment history is business data staff read in-product (clarified 2026-08-25), which is why it is a table rather than the structured-log approach spec 004 chose for security events.

**Alternatives considered**:
- *Prisma middleware / client extension auditing writes globally*: rejected — implicit, hard to unit test, and it cannot record the acting user without threading request context through a global hook.
- *PostgreSQL triggers*: rejected — moves business logic out of the typed layer and out of reach of Jest, and the actor is not available to the database.
- *Structured logs only*: rejected by the clarification; logs are not queryable in-product.

---

## Decision 6 — Cross-scope reads answer 404, not 403

**Decision**: When a caller is authenticated but the target appointment is outside their scope (another patient's appointment, another doctor's assignment, a clinic the receptionist is not assigned to), respond `404 NOT_FOUND` with `errors.appointments.not_found`. Reserve `403 FORBIDDEN` for attempts that are role-wrong regardless of the specific record — for example a patient calling a status-transition endpoint at all.

**Rationale**: FR-024 requires that unauthorized reads not reveal whether an appointment exists. A 403 on an existing record and a 404 on a missing one is an existence oracle over sequential probing. Returning 404 for both collapses the distinction. The split is intentional and testable: role-shaped denials (patient touching a doctor-only capability) leak nothing about records, so 403 there is both honest and useful.

**Alternatives considered**:
- *403 for everything*: rejected — the oracle above.
- *404 for everything including role-wrong calls*: rejected — it would make a patient's misuse of a doctor endpoint indistinguishable from a typo'd id, hurting client diagnosability for no privacy gain.

**Implementation note**: `HttpExceptionFilter`'s `ErrorCategory` union gains `SERVICE_UNAVAILABLE` for FR-032's fail-closed 503. `NOT_FOUND`, `CONFLICT`, `FORBIDDEN`, and `VALIDATION_ERROR` already exist and are reused unchanged.

---

## Decision 7 — Offset pagination with a hard cap, rejecting over-cap requests

**Decision**: A shared `PaginationQueryDto` (`page` ≥ 1 default 1, `pageSize` 1..100 default 20) plus a `Page<T>` envelope `{ items, page, pageSize, total }`. `pageSize=250` is a `400 VALIDATION_ERROR` from the global pipe, not a silent clamp to 100. Listings spanning multiple patients additionally require `from`/`to` dates (FR-026) and are ordered by `startsAt`.

**Rationale**: FR-025 states the over-cap request must be rejected rather than capped, so the bound belongs in the DTO where `I18nValidationPipe` enforces it before any service runs — this is Constitution III applied literally. Offset paging is the right fit because appointment listings are date-bounded and ordered by a non-unique `startsAt`, so a cursor would need a composite tiebreaker for no benefit at these volumes; the mandatory date range keeps deep offsets from ever appearing.

**Alternatives considered**:
- *Cursor/keyset pagination*: rejected as premature; revisit if an unbounded feed appears.
- *Silently clamping over-cap page sizes*: contradicts FR-025.
- *No pagination*: contradicts FR-025 and SC-010.

---

## Decision 8 — Time-off conflicts are rejected by a pre-check inside the write transaction

**Decision**: `POST /doctors/:doctorId/time-off` opens a transaction, queries active appointments overlapping the requested period, and if any exist aborts with `errors.scheduling.time_off_conflicts_appointments`, returning the blocking appointments in the error payload's `details`. Nothing is cancelled automatically (FR-005).

**Rationale**: The clarification chose rejection over auto-cancellation, so the conflicting set is the useful part of the response — telling a doctor "conflict exists" without naming the appointments makes the rule unusable. Doing the check inside the transaction that would write the row prevents an appointment being booked into the period between the check and the insert. Enumerating blockers in an error payload requires the filter to pass through an optional `details` field, which is additive to the existing envelope.

**Alternatives considered**:
- *Accept and auto-cancel*: rejected by the clarification — it silently cancels patient bookings.
- *Accept and flag a pending-conflicts queue*: rejected by the clarification; it permits a state where a patient is booked with a doctor known to be absent.

---

## Decision 9 — New configuration surface

**Decision**: Extend `envSchema` (Zod) and `ApplicationConfiguration` with four values, all defaulted so existing `.env` files keep working:

| Variable | Default | Requirement |
|----------|---------|-------------|
| `APPOINTMENT_BOOKING_HORIZON_DAYS` | `90` | FR-010, assumption |
| `APPOINTMENT_PATIENT_CANCEL_CUTOFF_MINUTES` | `120` | FR-021 |
| `APPOINTMENT_SLOT_LOCK_TTL_MS` | `5000` | FR-012, PLAN.md SPEC-021 |
| `APPOINTMENT_LIST_MAX_PAGE_SIZE` | `100` | FR-025 |

**Rationale**: The spec calls the horizon and cutoff configurable per deployment, and the existing `env.schema.ts` + `configuration.ts` pair is the established mechanism (mirroring `AUTH_ACCESS_TTL_SECONDS`). Defaults matching the spec's stated values mean the aggregate startup validation in `parseEnvironment` never newly fails for existing deployments. `.env.example` gains the four names as commented optional entries, consistent with how the auth TTLs are documented.

**Alternatives considered**:
- *Hardcoded constants*: contradicts "configurable per deployment".
- *Database-stored practice settings*: real capability, but no requirement asks for runtime editing, and it would add an entity and an admin surface outside this phase's scope.
