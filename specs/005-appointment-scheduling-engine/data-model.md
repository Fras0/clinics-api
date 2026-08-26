# Phase 1 Data Model: Clinic Scheduling & Appointment Engine

**Feature**: `005-appointment-scheduling-engine` | **Date**: 2026-08-25

Extends the existing `prisma/schema.prisma` (which already holds `User`, `PatientProfile`, `DoctorProfile`, `AuthSession`, `RenewalCredential` and the `Role` / `AccountStatus` / `CredentialStatus` enums). All new UUID primary keys follow the established `@default(dbgenerated("gen_random_uuid()")) @db.Uuid` convention.

## New enums

| Enum | Values | Notes |
|------|--------|-------|
| `Weekday` | `MONDAY`, `TUESDAY`, `WEDNESDAY`, `THURSDAY`, `FRIDAY`, `SATURDAY`, `SUNDAY` | Named rather than `Int 0..6` so no caller has to remember whether the week starts on Sunday (Constitution I). |
| `AppointmentStatus` | `SCHEDULED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `NO_SHOW` | FR-017. `SCHEDULED` and `IN_PROGRESS` are the "active" statuses that occupy a slot. |
| `AppointmentEventType` | `BOOKED`, `RESCHEDULED`, `CANCELLED`, `STATUS_CHANGED` | FR-028. |

## Models

### `Clinic`

A physical location where care is delivered (FR-001).

| Field | Type | Attributes / rules |
|-------|------|--------------------|
| `id` | `String` | PK, uuid |
| `name` | `String` | 2..160 chars |
| `addressLine` | `String` | 3..255 chars |
| `phone` | `String` | E.164-ish, matches the existing profile phone style |
| `timezone` | `String` | IANA identifier, validated against `Intl.supportedValuesOf('timeZone')` at the boundary (FR-031) |
| `isActive` | `Boolean` | `@default(true)`; deactivation stops new slot offers but preserves existing appointments |
| `createdAt` / `updatedAt` | `DateTime` | `@default(now())` / `@updatedAt` |

Relations: `workingWindows`, `appointments`, `receptionistAssignments`.
Indexes: `@@index([isActive])`.

---

### `DoctorWorkingWindow`

A recurring weekly availability block for one doctor at one clinic (FR-002).

| Field | Type | Attributes / rules |
|-------|------|--------------------|
| `id` | `String` | PK, uuid |
| `doctorId` | `String` | uuid → `User.id` (must have `role = DOCTOR`, checked in the service) |
| `clinicId` | `String` | uuid → `Clinic.id` |
| `weekday` | `Weekday` | |
| `startMinute` | `Int` | 0..1439, minutes from clinic-local midnight |
| `endMinute` | `Int` | 1..1440, **must exceed `startMinute`** (FR-003) |
| `slotMinutes` | `Int` | 5..240; the trailing remainder of `(end - start) % slotMinutes` is simply not offered |
| `createdAt` / `updatedAt` | `DateTime` | |

Relations: `doctor User`, `clinic Clinic` (both `onDelete: Cascade`).
Indexes: `@@index([doctorId, weekday])`, `@@index([clinicId])`.

**Overlap rule (FR-003)**: no two windows for the same `doctorId` + `weekday` + `clinicId` may overlap as half-open `[startMinute, endMinute)` intervals. Enforced by a transactional pre-check; the equality case is additionally impossible via `@@unique([doctorId, clinicId, weekday, startMinute])`.

---

### `DoctorTimeOff`

A dated period suppressing availability regardless of the weekly pattern (FR-004).

| Field | Type | Attributes / rules |
|-------|------|--------------------|
| `id` | `String` | PK, uuid |
| `doctorId` | `String` | uuid → `User.id` |
| `startsAt` | `DateTime` | `timestamptz`, inclusive |
| `endsAt` | `DateTime` | `timestamptz`, exclusive, must exceed `startsAt` |
| `reason` | `String?` | ≤ 500 chars |
| `createdAt` | `DateTime` | |

Relations: `doctor User` (`onDelete: Cascade`).
Indexes: `@@index([doctorId, startsAt])`, `@@index([doctorId, endsAt])`.

Time off is doctor-wide, not per clinic — a doctor on leave is unavailable everywhere, which is what makes FR-008 hold.

---

### `ReceptionistClinicAssignment`

Which clinics a receptionist may act on (FR-027); administrators are exempt and act practice-wide.

| Field | Type | Attributes / rules |
|-------|------|--------------------|
| `userId` | `String` | uuid → `User.id` (must have `role = RECEPTIONIST`) |
| `clinicId` | `String` | uuid → `Clinic.id` |
| `assignedAt` | `DateTime` | `@default(now())` |
| `assignedById` | `String` | uuid → `User.id` (the acting administrator) |

Primary key: `@@id([userId, clinicId])` — the join table cannot hold duplicates by construction.
Indexes: `@@index([clinicId])`.

A receptionist with zero rows here can act on no appointments (FR-027), so absence of a row is the deny default rather than a special case.

---

### `Appointment`

A reserved consultation (FR-016).

| Field | Type | Attributes / rules |
|-------|------|--------------------|
| `id` | `String` | PK, uuid |
| `patientId` | `String` | uuid → `User.id` (role `PATIENT`) |
| `doctorId` | `String` | uuid → `User.id` (role `DOCTOR`) |
| `clinicId` | `String` | uuid → `Clinic.id` |
| `startsAt` | `DateTime` | `timestamptz`; must align to a published slot boundary (FR-014) |
| `endsAt` | `DateTime` | `timestamptz`; `startsAt + slotMinutes` |
| `status` | `AppointmentStatus` | `@default(SCHEDULED)` |
| `cancellationReason` | `String?` | ≤ 500 chars; required when moving to `CANCELLED` |
| `bookedById` | `String` | uuid → `User.id`; the patient themselves or the acting receptionist (FR-011) |
| `createdAt` / `updatedAt` | `DateTime` | |

Relations: `patient`, `doctor`, `bookedBy` (all `User`, named relations), `clinic Clinic`, `events AppointmentEvent[]`.

Indexes:
- `@@index([doctorId, startsAt])` — slot computation and the concurrency path
- `@@index([patientId, startsAt])` — patient history listing and the overlap check (FR-015)
- `@@index([clinicId, startsAt])` — receptionist and administrator date-range listings (FR-026)
- `@@index([status])`

**Hand-written DDL in the migration** (Prisma cannot express partial unique indexes):

```sql
-- FR-012: at most one live appointment per doctor-instant; cancelled rows free the slot (FR-018, SC-006)
CREATE UNIQUE INDEX "appointment_active_doctor_slot_key"
  ON "Appointment" ("doctorId", "startsAt")
  WHERE "status" IN ('SCHEDULED', 'IN_PROGRESS');

-- FR-015: a patient cannot hold two live appointments starting at the same instant
CREATE UNIQUE INDEX "appointment_active_patient_slot_key"
  ON "Appointment" ("patientId", "startsAt")
  WHERE "status" IN ('SCHEDULED', 'IN_PROGRESS');
```

The doctor index is the system's authority on single occupancy. The patient index covers the same-instant case cheaply; the broader "overlapping, not identical" patient conflict is caught by a transactional range query, since equal-length aligned slots make exact-start collisions the dominant case.

---

### `AppointmentEvent`

An immutable record of one change (FR-028). Insert-only: no update or delete path exists in code or API.

| Field | Type | Attributes / rules |
|-------|------|--------------------|
| `id` | `String` | PK, uuid |
| `appointmentId` | `String` | uuid → `Appointment.id`, `onDelete: Cascade` |
| `type` | `AppointmentEventType` | |
| `actorId` | `String` | uuid → `User.id`; who performed the change |
| `actorRole` | `Role` | denormalized so history stays truthful if a user's role later changes |
| `fromStatus` | `AppointmentStatus?` | null for `BOOKED` |
| `toStatus` | `AppointmentStatus` | |
| `fromStartsAt` | `DateTime?` | set only for `RESCHEDULED` |
| `toStartsAt` | `DateTime?` | set only for `RESCHEDULED` |
| `reason` | `String?` | ≤ 500 chars |
| `occurredAt` | `DateTime` | `@default(now())` |

Indexes: `@@index([appointmentId, occurredAt])`.

---

## Validation rules by requirement

| Rule | Where enforced | Requirement |
|------|----------------|-------------|
| Clinic name/address/phone shape, valid IANA timezone | DTO + `class-validator` via global pipe | FR-001, FR-031 |
| `startMinute < endMinute`, bounds, `slotMinutes` range | DTO | FR-003 |
| No overlapping windows for a doctor/weekday/clinic | Service pre-check in transaction + `@@unique` on identical starts | FR-003 |
| Time off must not overlap active appointments | Service pre-check in the same transaction as the insert | FR-005 |
| Doctor edits only own schedule; admin may edit any | `@Roles()` + ownership check | FR-006 |
| Slot alignment, inside working hours, not in time off, not past | `slot-generation.ts` (pure) re-validated server-side at booking | FR-014 |
| Date not past, within booking horizon | `AvailableSlotsQueryDto` + config | FR-010 |
| One live appointment per doctor-instant | **Partial unique index** (+ Redis try-lock) | FR-012 |
| No patient double-booking | Partial unique index + transactional range query | FR-015 |
| Legal transitions only | `appointment-transitions.ts` (pure, exhaustive) | FR-017 |
| Reschedule keeps patient/doctor/clinic | Service rejects any differing ids | FR-018, FR-019 |
| Patient cutoff (default 120 min); staff and assigned doctor exempt | `appointment-policy.ts` (pure) + config | FR-021 |
| `NO_SHOW` only after `endsAt` | `appointment-policy.ts` (pure) | FR-023 |
| Read/act scope by role and clinic assignment | `appointment-access.ts` (pure) predicates | FR-024, FR-027 |
| Page size 1..100 default 20; over-cap rejected | `PaginationQueryDto` via global pipe | FR-025 |
| Date range required on multi-patient listings | `ListAppointmentsQueryDto` | FR-026 |
| History immutable and scope-matched | Insert-only service; read reuses the appointment predicate | FR-028, FR-029 |

## State transitions (FR-017)

```text
                 ┌──────────────► CANCELLED (terminal)
                 │
SCHEDULED ───────┼──────────────► NO_SHOW   (terminal, only after endsAt — FR-023)
                 │
                 └─► IN_PROGRESS ─► COMPLETED (terminal)
```

Exactly four legal edges. `IN_PROGRESS → CANCELLED`, any return to `SCHEDULED`, and any move out of a terminal status are rejected with `errors.appointments.invalid_transition`. Booking creates a row directly in `SCHEDULED` and is not modelled as a transition.

## Relationship overview

```text
User (ADMIN/DOCTOR/RECEPTIONIST/PATIENT)
 ├─ DoctorWorkingWindow  (doctor 1..n, per clinic)
 ├─ DoctorTimeOff        (doctor 1..n)
 ├─ ReceptionistClinicAssignment (receptionist n..n Clinic)
 └─ Appointment          (as patient, as doctor, as bookedBy)

Clinic
 ├─ DoctorWorkingWindow
 ├─ ReceptionistClinicAssignment
 └─ Appointment

Appointment ──1..n──► AppointmentEvent (insert-only)
```

## Migration

Single migration `init_scheduling_appointments` containing Prisma-generated DDL for the three enums and six models, followed by the two partial unique index statements above. Additive only — no existing table is altered, so it is safe to apply to a database already carrying the Phase 0–1 migrations.
