# Data Model: Clinical Records, Prescriptions & Follow-ups

**Feature**: `006-clinical-records-followups` | **Date**: 2026-08-27

Eight new models and four new enums, shipped as one migration. All identifiers are `@db.Uuid` with `@default(uuid(4))`, all instants are `timestamptz`, and all money-free numerics are exact types — matching the conventions already in `prisma/schema.prisma`.

## Entity overview

| Model | Purpose | Spec entity | Mutability |
|---|---|---|---|
| `MedicalRecord` | The clinical account of one visit | Clinical Record | Content editable within the amendment window only |
| `MedicalRecordRevision` | Superseded content snapshot | Clinical Record Amendment | Append-only |
| `MedicalRecordAddendum` | Post-window appended note | Clinical Record Addendum | Append-only |
| `MedicalRecordLateEntryGrant` | Single-use administrator authorization | (implements FR-002a) | Insert + one-time consume |
| `Prescription` | A dated medication order | Prescription | Status only (issue → cancel) |
| `PrescriptionItem` | One medication line | Prescription Item | Immutable after creation |
| `FollowUp` | A recommendation to be seen again | Follow-up | State machine |
| `FollowUpNotification` | Undelivered notification outbox | Follow-up Notification Event | Append-only |
| `ClinicalAccessAudit` | One recorded access attempt | Clinical Access Audit Entry | Append-only |

`ClinicalAccessAudit` is listed here for completeness but belongs to the cross-cutting `common/audit` concern rather than to any feature module.

## New enums

```prisma
enum FollowUpStatus {
  PENDING
  SCHEDULED
  CANCELLED
}

enum PrescriptionStatus {
  ISSUED
  CANCELLED
}

enum FollowUpNotificationType {
  CREATED
  SCHEDULED
  CANCELLED
  DUE_REMINDER
}

enum ClinicalAccessOutcome {
  GRANTED
  REFUSED
}
```

---

## `MedicalRecord`

The permanent clinical account of one visit (FR-001 through FR-007b).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `appointmentId` | `String @unique @db.Uuid` | Unique enforces FR-003, one record per visit |
| `patientId` | `String @db.Uuid` | Denormalized from the appointment for history queries |
| `doctorId` | `String @db.Uuid` | Authoring doctor (FR-004) |
| `clinicId` | `String @db.Uuid` | Denormalized; drives receptionist scoping and FR-033 timezone |
| `chiefComplaint` | `String @db.VarChar(500)` | **Required** — the only mandatory clinical field (FR-001) |
| `diagnosis` | `String? @db.VarChar(2000)` | Optional (FR-001) |
| `clinicalNotes` | `String?` | Optional, unbounded text |
| `temperatureCelsius` | `Decimal? @db.Decimal(4,1)` | Vitals, all optional (FR-005) |
| `systolicMmHg` | `Int?` | |
| `diastolicMmHg` | `Int?` | |
| `pulseBpm` | `Int?` | |
| `respiratoryRatePerMin` | `Int?` | |
| `oxygenSaturationPct` | `Int?` | |
| `weightKg` | `Decimal? @db.Decimal(5,2)` | |
| `heightCm` | `Decimal? @db.Decimal(4,1)` | |
| `lateEntry` | `Boolean @default(false)` | Permanent marker (FR-002b) |
| `lateEntryGrantId` | `String? @unique @db.Uuid` | Set when created past the deadline |
| `createdAt` | `DateTime @default(now())` | True creation time, distinct from the visit date |
| `updatedAt` | `DateTime @updatedAt` | |

**Relations**: `appointment` (1:1), `patient`/`doctor` → `User`, `clinic` → `Clinic`, `revisions` (1:N), `addenda` (1:N), `prescriptions` (1:N), `followUp` (0:1), `lateEntryGrant` (0:1).

**Indexes**: `@@index([patientId, createdAt(sort: Desc)])` serves the most-recent-first history listing of FR-008 under SC-004's 3-second budget. `@@index([doctorId])` and `@@index([clinicId])` serve authorship and receptionist-scoped lookups.

**Hand-written `CHECK` constraints** (Decision 1 — Prisma cannot express these; the bounds live in `src/common/vitals/vital-ranges.ts` and the migration must be generated from the same table):

| Measurement | Range |
|---|---|
| `temperatureCelsius` | 25.0 – 45.0 |
| `systolicMmHg` | 50 – 300 |
| `diastolicMmHg` | 20 – 200 |
| `pulseBpm` | 20 – 300 |
| `respiratoryRatePerMin` | 4 – 80 |
| `oxygenSaturationPct` | 50 – 100 |
| `weightKg` | 0.2 – 500.00 |
| `heightCm` | 20.0 – 260.0 |

Each constraint is written `CHECK (col IS NULL OR col BETWEEN lo AND hi)` so absent measurements stay absent (FR-005) rather than being coerced to a default. A ninth constraint, `CHECK (systolicMmHg IS NULL OR diastolicMmHg IS NULL OR systolicMmHg > diastolicMmHg)`, rejects physiologically impossible pairs.

**Validation rules** (enforced at the boundary per Constitution III, and again in the database):

- `chiefComplaint` must be present and non-blank; absence is a localized validation rejection (FR-001).
- Unknown measurement keys are stripped-and-rejected by the global pipe's `whitelist` setting, implementing FR-005b.
- Creation requires the appointment to be `IN_PROGRESS` or `COMPLETED` (FR-002) and the caller to be its assigned doctor.
- Creation requires `now - appointment.endsAt <= MEDICAL_RECORD_CREATION_DEADLINE_HOURS`, or an unconsumed grant (FR-002a).

---

## `MedicalRecordRevision`

Append-only snapshot of superseded content (FR-007, SC-005).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `recordId` | `String @db.Uuid` | |
| `revisionNumber` | `Int` | Monotonic per record, starting at 1 |
| `chiefComplaint` | `String @db.VarChar(500)` | Full snapshot of the *previous* content |
| `diagnosis` | `String? @db.VarChar(2000)` | |
| `clinicalNotes` | `String?` | |
| *(all eight vitals)* | *(same types as `MedicalRecord`)* | Snapshot, no `CHECK` needed — already validated when current |
| `amendedById` | `String @db.Uuid` | |
| `amendedAt` | `DateTime @default(now())` | |

**Constraints**: `@@unique([recordId, revisionNumber])` guarantees a gap-free, replayable sequence, which is what makes SC-005's "reconstructs every version ever stored" verifiable. `@@index([recordId])`.

**Immutability**: written only by `MedicalRecordRevisionsService.record(tx, ...)`, which requires a transaction client so the revision and the edit commit atomically. No update or delete path exists in application code — the same construction that made `AppointmentEvent` provably complete in Phase 2.

---

## `MedicalRecordAddendum`

Append-only note added after the amendment window closes (FR-007a, FR-007b).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `recordId` | `String @db.Uuid` | |
| `body` | `String` | Required, non-blank |
| `authorId` | `String @db.Uuid` | Must be the record's authoring doctor (FR-007a) |
| `createdAt` | `DateTime @default(now())` | |

**Indexes**: `@@index([recordId, createdAt])` — addenda are returned in the order written (FR-007b).

An addendum never alters the record, so it produces no revision. A record may carry any number.

---

## `MedicalRecordLateEntryGrant`

Single-use administrator authorization for a past-deadline record (FR-002a, Decision 6).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `appointmentId` | `String @unique @db.Uuid` | Unique prevents a standing exemption |
| `authorizedById` | `String @db.Uuid` | The administrator |
| `reason` | `String @db.VarChar(500)` | |
| `createdAt` | `DateTime @default(now())` | |
| `consumedAt` | `DateTime?` | Set when the doctor's record is created |

Consumption happens in the same transaction as the record insert, so a grant can never be spent without producing a record.

---

## `Prescription`

A dated medication order against one clinical record (FR-015 through FR-021).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `recordId` | `String @db.Uuid` | A record may carry several (FR-021) |
| `patientId` | `String @db.Uuid` | Denormalized for scoped reads |
| `doctorId` | `String @db.Uuid` | Issuing doctor, must be the record's author |
| `clinicId` | `String @db.Uuid` | Denormalized for receptionist scoping (FR-019) |
| `closingNote` | `String? @db.VarChar(1000)` | Optional (FR-015) |
| `status` | `PrescriptionStatus @default(ISSUED)` | |
| `cancellationReason` | `String? @db.VarChar(500)` | Required when cancelling (FR-020) |
| `cancelledById` | `String? @db.Uuid` | |
| `cancelledAt` | `DateTime?` | |
| `issuedAt` | `DateTime @default(now())` | |

**Indexes**: `@@index([recordId])`, `@@index([patientId, issuedAt(sort: Desc)])`.

**State**: `ISSUED → CANCELLED` only. Cancellation never deletes items (FR-020); a cancelled prescription stays fully readable.

---

## `PrescriptionItem`

One medication line (FR-016).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `prescriptionId` | `String @db.Uuid` | Cascade delete declared but never exercised — prescriptions are not deletable |
| `position` | `Int` | Preserves the order the doctor entered |
| `medicationName` | `String @db.VarChar(200)` | Free text (Assumptions) |
| `dosage` | `String @db.VarChar(100)` | |
| `frequency` | `String @db.VarChar(100)` | |
| `durationDays` | `Int` | |
| `instructions` | `String? @db.VarChar(500)` | |

**Constraints**: `@@unique([prescriptionId, position])`; `CHECK (durationDays > 0)` backing FR-016's positive-whole-days rule at the database level.

Duplicate medication names within one prescription are explicitly allowed (Edge Cases — staggered dosing regimens are legitimate), which is why no uniqueness exists on `medicationName`.

---

## `FollowUp`

A recommendation that the patient be seen again (FR-022 through FR-030).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `recordId` | `String @db.Uuid` | Originating visit |
| `patientId` | `String @db.Uuid` | |
| `recommendingDoctorId` | `String @db.Uuid` | |
| `clinicId` | `String @db.Uuid` | Drives receptionist queue scoping (FR-026) |
| `timeframeDays` | `Int` | As supplied by the doctor |
| `recommendedDate` | `DateTime @db.Date` | Derived: visit date + timeframe (FR-022) |
| `reason` | `String @db.VarChar(500)` | |
| `status` | `FollowUpStatus @default(PENDING)` | |
| `linkedAppointmentId` | `String? @unique @db.Uuid` | Unique — one appointment satisfies at most one follow-up |
| `substitutedDoctorReason` | `String? @db.VarChar(500)` | Set only when the booked doctor differs (FR-028b) |
| `dismissedById` | `String? @db.Uuid` | |
| `dismissalReason` | `String? @db.VarChar(500)` | |
| `createdAt` / `updatedAt` | `DateTime` | |

**Constraints**: a partial unique index on `recordId` restricted to `status = 'PENDING'` enforces FR-024's one-open-follow-up-per-visit rule in the database rather than in a check-then-insert race. `CHECK (timeframeDays > 0)` backs FR-023.

**Indexes**: `@@index([clinicId, status, recommendedDate])` serves the pending queue of FR-026 and FR-027 — scoped by clinic, filtered to pending, ordered soonest first — as a single index scan. `@@index([recommendingDoctorId, status])` serves the doctor's own view.

### State transitions (FR-025)

| From | To | Trigger | Actor |
|---|---|---|---|
| `PENDING` | `SCHEDULED` | Appointment linked | Receptionist (assigned clinic), administrator, or the patient (FR-028a) |
| `PENDING` | `CANCELLED` | Dismissed with a reason | Recommending doctor or administrator (FR-030) |
| `SCHEDULED` | `PENDING` | Linked appointment cancelled | System, inside the cancellation transaction (FR-029) |

Every other pair is rejected with a localized invalid-transition error. The table lives in `follow-up-transitions.ts` typed as `Readonly<Record<FollowUpStatus, readonly FollowUpStatus[]>>`, so adding a state without handling it is a compile error, and the full 3×3 matrix is unit-tested red-first per SC-009.

Note that `CANCELLED` is terminal here, unlike `SCHEDULED` — a dismissed recommendation is a clinical judgment that is not undone by rebooking.

---

## `FollowUpNotification`

Append-only outbox of undelivered notifications (FR-031 through FR-031c).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `followUpId` | `String @db.Uuid` | |
| `type` | `FollowUpNotificationType` | |
| `emittedAt` | `DateTime @default(now())` | |

**The load-bearing constraint** is a hand-written partial unique index:

```sql
CREATE UNIQUE INDEX "FollowUpNotification_due_reminder_once"
  ON "FollowUpNotification" ("followUpId")
  WHERE "type" = 'DUE_REMINDER';
```

This makes FR-031b's at-most-once guarantee a database fact that survives concurrent cron scans, process restarts, and a follow-up returning to `PENDING` after its reminder was already emitted — in that last case the re-emission simply conflicts and is swallowed, so no bookkeeping flag is needed (Decision 3). State-change notifications are deliberately outside the index, since a follow-up legitimately emits `CREATED`, then `SCHEDULED`, then possibly `CANCELLED`.

**Indexes**: `@@index([followUpId, emittedAt])`.

No delivery state is modeled. Nothing is sent in this phase (Assumptions); a later notification feature adds its own delivery tracking against these rows.

---

## `ClinicalAccessAudit`

Append-only record of one attempt to read clinical content (FR-034, FR-035, SC-011).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @db.Uuid` | |
| `requesterId` | `String @db.Uuid` | |
| `requesterRole` | `Role` | Existing enum |
| `subjectPatientId` | `String? @db.Uuid` | Null when the request failed before the subject resolved |
| `resource` | `String @db.VarChar(64)` | e.g. `MEDICAL_HISTORY`, `PRESCRIPTION` |
| `resourceId` | `String? @db.Uuid` | |
| `outcome` | `ClinicalAccessOutcome` | |
| `occurredAt` | `DateTime @default(now())` | |

**Indexes**: `@@index([subjectPatientId, occurredAt(sort: Desc)])` for "who has read this patient's data", the question a breach inquiry actually asks. `@@index([requesterId, occurredAt(sort: Desc)])` for the mirror question. `@@index([occurredAt])` supports the eventual retention purge.

**Exclusion**: no entry is written when a patient successfully reads their own data (FR-034). Refused attempts are always written, including a patient's refused attempt on someone else's data. Readable only by administrators.

---

## Relationship summary

```text
Appointment 1───1 MedicalRecord 1───N MedicalRecordRevision
     │                  │
     │                  ├───N MedicalRecordAddendum
     │                  ├───N Prescription 1───N PrescriptionItem
     │                  └───0..1 FollowUp 1───N FollowUpNotification
     │                                │
     └───0..1 ────────────────────────┘  (linkedAppointmentId, unique)

Appointment 1───0..1 MedicalRecordLateEntryGrant
User (patient/doctor/admin) ──── referenced by all of the above
Clinic ──── denormalized onto MedicalRecord, Prescription, FollowUp
```

The dashed second edge from `Appointment` to `FollowUp` is the *satisfying* appointment, distinct from the *originating* visit reached through `MedicalRecord`. Both are needed: FR-029 must find the follow-up from a cancelled appointment, and the queue must show which visit prompted the recommendation.

## Migration notes

One migration, `2026XXXXXXXXXX_init_clinical_records`, containing in order:

1. Four `CREATE TYPE` statements for the new enums.
2. Prisma-generated `CREATE TABLE` and foreign keys for the nine tables.
3. Prisma-generated indexes.
4. Nine hand-written vitals `CHECK` constraints (eight ranges plus the systolic/diastolic ordering rule).
5. One hand-written `CHECK (durationDays > 0)` on `PrescriptionItem`.
6. One hand-written partial unique index on `FollowUp("recordId") WHERE status = 'PENDING'`.
7. One hand-written partial unique index on `FollowUpNotification("followUpId") WHERE type = 'DUE_REMINDER'`.

Steps 4 through 7 must be re-applied by hand if the migration is ever regenerated, and each is covered by an integration test that attempts the violation directly against the database rather than through the service layer — the only way to prove the guarantee lives where Constitution II requires it.

No existing table is altered. The `appointments` module change (FR-029) is behavioral only and touches no schema.
