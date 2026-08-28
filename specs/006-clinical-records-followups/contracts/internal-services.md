# Contract: Internal Service Interfaces

**Feature**: `006-clinical-records-followups`

These are the cross-module seams. Each exists because a guarantee spans a boundary, and each signature is shaped to make the guarantee hard to violate.

---

## `FollowUpLinkService` — exported by `FollowUpsModule`

The only service this feature exports to another module. `AppointmentsModule` imports `FollowUpsModule`; `FollowUpsModule` does **not** import `AppointmentsModule` and reads appointment facts through `PrismaService` directly, which is what keeps the dependency acyclic (Decision 4).

```typescript
@Injectable()
export class FollowUpLinkService {
  /**
   * Revert a follow-up satisfied by `appointmentId` back to PENDING (FR-029).
   * No-op when the appointment satisfies no follow-up.
   *
   * Requires a transaction client so the revert commits atomically with the
   * cancellation — an appointment can never be cancelled while leaving a
   * follow-up stranded in SCHEDULED pointing at a dead appointment.
   */
  releaseForCancelledAppointment(
    tx: Prisma.TransactionClient,
    appointmentId: string,
  ): Promise<void>;
}
```

**Caller**: `AppointmentsService.cancel`, inside its existing `runInTransaction` block. This is the only change to the `appointments` module and it touches no schema.

**Why a transaction client is in the signature**: it makes the atomicity requirement of FR-029 unforgeable rather than conventional — there is no way to call this method outside a transaction. The same discipline `AppointmentHistoryService.record` established in Phase 2.

---

## `FollowUpReminderService` — internal to `FollowUpsModule`

```typescript
@Injectable()
export class FollowUpReminderService {
  /**
   * Emit DUE_REMINDER notifications for every PENDING follow-up whose
   * recommended date is within the configured lead time of `now` (FR-031a).
   *
   * `now` is a parameter, never `new Date()` internally, so SC-012 is testable
   * by advancing a supplied clock instead of waiting on wall time.
   *
   * At-most-once (FR-031b) is guaranteed by a partial unique index, not by this
   * method: a duplicate insert conflicts and is swallowed. Safe to call
   * concurrently, repeatedly, or after a restart.
   *
   * @returns the number of reminders newly emitted
   */
  emitDueReminders(now: Date): Promise<number>;
}
```

**Caller**: `FollowUpReminderScheduler`, a thin `@Cron` wrapper whose entire body is `await this.reminders.emitDueReminders(new Date())`. Keeping the wrapper logic-free is what allows the scan to be tested without the scheduler running.

A follow-up flagged with a recommended date nearer than the lead time emits its reminder on the first scan after creation (FR-031b).

---

## `FollowUpNotificationsService` — internal to `FollowUpsModule`

```typescript
@Injectable()
export class FollowUpNotificationsService {
  /** Append-only outbox write (FR-031c). Requires a transaction client. */
  record(
    tx: Prisma.TransactionClient,
    entry: { followUpId: string; type: FollowUpNotificationType },
  ): Promise<void>;
}
```

Every state change writes its notification in the same transaction as the change itself, so the outbox can never disagree with the follow-up's state. No update or delete path exists.

---

## `MedicalRecordRevisionsService` — internal to `MedicalRecordsModule`

```typescript
@Injectable()
export class MedicalRecordRevisionsService {
  /**
   * Snapshot the *previous* content of a record before an amendment overwrites
   * it (FR-007). Assigns the next `revisionNumber` within the transaction, so
   * the sequence is gap-free and replayable (SC-005).
   */
  recordRevision(
    tx: Prisma.TransactionClient,
    previous: MedicalRecordSnapshot,
    amendedById: string,
  ): Promise<void>;

  /** Append a post-window addendum (FR-007a). Never supersedes content. */
  appendAddendum(
    tx: Prisma.TransactionClient,
    entry: { recordId: string; authorId: string; body: string },
  ): Promise<void>;
}
```

---

## `ClinicalAuditService` and the audit interceptor — `src/common/audit/`

```typescript
/** Marks a handler as an auditable clinical read (FR-034). */
export const AuditsClinicalAccess = (resource: ClinicalAuditResource): MethodDecorator;

@Injectable()
export class ClinicalAuditService {
  /**
   * Append one audit entry. Throws ClinicalAuditUnavailableError (503) on
   * failure — this feature fails closed rather than serving an unlogged
   * clinical read (Decision 5).
   */
  record(entry: ClinicalAccessAuditEntry): Promise<void>;
}

/** Request-scoped stash for the subject patient, set by services once resolved. */
export class ClinicalAuditContext {
  setSubjectPatient(patientId: string): void;
  subjectPatientId(): string | undefined;
}
```

**Interceptor behavior**, which is where SC-011's "exactly one entry" comes from:

1. Before the handler, note the requester from `AuthContext` and the resource from the decorator.
2. Resolve the subject patient from the route's `patientId` param if present.
3. Run the handler. On success, outcome is `GRANTED`; on any thrown error, outcome is `REFUSED`.
4. If the service resolved the subject during the handler, take it from `ClinicalAuditContext`, overriding step 2.
5. **Skip entirely** when the requester is the subject patient *and* the outcome is `GRANTED` (FR-034's sole exception). A patient's *refused* attempt on someone else's data is always recorded.
6. Write exactly one entry. Re-throw the original error unchanged so the client still sees the correct domain error.

Auditing both outcomes from one place is the whole point: refusals are the paths that throw, and they are exactly the half a breach inquiry cares about. Scattering manual calls across services cannot guarantee coverage.

---

## Pure modules (no Nest context, unit-tested red-first)

These carry the decision logic that Constitution IV requires to be specified by test before implementation.

| Module | Exports | Covers |
|---|---|---|
| `follow-up-transitions.ts` | `FOLLOW_UP_TRANSITIONS: Readonly<Record<FollowUpStatus, readonly FollowUpStatus[]>>`, `canTransition(from, to)` | FR-025, SC-009 — the full 3×3 matrix |
| `follow-up-schedule.ts` | `recommendedDateFor(visitDate, timeframeDays, timezone)`, `isDueForReminder(recommendedDate, now, leadDays)`, `isOverdue(recommendedDate, now)` | FR-022, FR-027, FR-031a |
| `record-window.ts` | `isWithinCreationDeadline(visitEnd, now, hours)`, `isWithinAmendmentWindow(createdAt, now, hours)` | FR-002a, FR-006 |
| `vital-ranges.ts` | `VITAL_RANGES` table, `isWithinRange(measurement, value)` | FR-005a — **also the source for the migration's `CHECK` bounds**, so the two cannot drift |
| `clinical-access.ts` | `canReadClinicalContent(subject, target)`, `receptionistViewOnly(subject)` | FR-008 through FR-012, SC-001 |

`vital-ranges.ts` deserves emphasis: the same constant table feeds the DTO validators and the migration's `CHECK` constraints. If the two ever disagreed, the database would reject values the API accepted, producing a 500 instead of a localized 400. A unit test asserts the table matches the bounds documented in [data-model.md](../data-model.md).

---

## Configuration additions

Four new Zod-validated environment variables in `src/config/env.schema.ts`, surfaced through `ApplicationConfiguration` and injected with `APP_CONFIG`:

```typescript
MEDICAL_RECORD_CREATION_DEADLINE_HOURS: z.coerce.number().int().positive().default(72),
MEDICAL_RECORD_AMENDMENT_WINDOW_HOURS:  z.coerce.number().int().positive().default(24),
FOLLOW_UP_REMINDER_LEAD_DAYS:           z.coerce.number().int().positive().default(7),
CLINICAL_AUDIT_RETENTION_YEARS:         z.coerce.number().int().positive().default(7),
```

`CLINICAL_AUDIT_RETENTION_YEARS` fixes the FR-035 contract now; the purge job itself is out of scope for this feature, since nothing can age out for seven years and archival is better decided alongside the Phase 6 deployment work.
