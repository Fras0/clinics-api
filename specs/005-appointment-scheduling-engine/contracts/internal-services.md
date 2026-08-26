# Contract: Internal Services & Pure Modules

**Feature**: `005-appointment-scheduling-engine`

Signatures the implementation must satisfy. The pure modules carry no Nest decorators and no I/O, so their unit specs run without a testing module — the same pattern `test/unit/redis-logic.spec.ts` already uses for lock helpers.

---

## Pure: `src/modules/scheduling/slot-generation.ts` (FR-007 – FR-009)

```ts
export interface SlotWindow {
  readonly startMinute: number;   // clinic-local minutes from midnight
  readonly endMinute: number;
  readonly slotMinutes: number;
}

export interface BusyInterval {
  readonly startsAt: Date;        // absolute instants
  readonly endsAt: Date;
}

export interface GenerateSlotsInput {
  readonly date: string;          // YYYY-MM-DD, clinic-local calendar date
  readonly timezone: string;      // IANA
  readonly windows: readonly SlotWindow[];
  readonly busy: readonly BusyInterval[];   // active appointments (ALL clinics) + time off
  readonly now: Date;             // injected — never read the clock inside
}

export interface GeneratedSlot {
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly localStart: string;    // "HH:mm"
}

export function generateSlots(input: GenerateSlotsInput): readonly GeneratedSlot[];
```

Behaviour the unit spec must pin: subdivision from the window start; a trailing remainder shorter than `slotMinutes` is dropped; any slot intersecting a `busy` interval is dropped; slots with `startsAt <= now` are dropped; no windows or fully-busy day yields `[]`; `now` is a parameter so DST and past-time cases are deterministic.

---

## Pure: `src/modules/appointments/appointment-transitions.ts` (FR-017)

```ts
export const ALLOWED_TRANSITIONS: Readonly<Record<AppointmentStatus, readonly AppointmentStatus[]>>;
export const ACTIVE_STATUSES: readonly AppointmentStatus[];   // ['SCHEDULED', 'IN_PROGRESS']

export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean;
export function assertTransition(from: AppointmentStatus, to: AppointmentStatus): void;  // throws InvalidTransitionError
```

`ACTIVE_STATUSES` is the single definition of "occupies a slot" and must stay in step with the partial unique index predicate.

---

## Pure: `src/modules/appointments/appointment-policy.ts` (FR-021, FR-023)

```ts
export function isPatientCutoffPassed(startsAt: Date, now: Date, cutoffMinutes: number): boolean;
export function canMarkNoShow(endsAt: Date, now: Date): boolean;
export function isWithinBookingHorizon(target: Date, now: Date, horizonDays: number): boolean;
```

---

## Pure: `src/modules/appointments/appointment-access.ts` (FR-024, FR-027)

```ts
export interface AppointmentScopeSubject {
  readonly userId: string;
  readonly role: Role;
  readonly assignedClinicIds: readonly string[];   // empty for non-receptionists
}

export interface AppointmentScopeTarget {
  readonly patientId: string;
  readonly doctorId: string;
  readonly clinicId: string;
}

export function canReadAppointment(s: AppointmentScopeSubject, t: AppointmentScopeTarget): boolean;
export function canCancelAppointment(s: AppointmentScopeSubject, t: AppointmentScopeTarget): boolean;
export function canTransitionStatus(s: AppointmentScopeSubject, t: AppointmentScopeTarget): boolean;
```

Rules: `ADMIN` always true. `PATIENT` iff `userId === t.patientId`. `DOCTOR` iff `userId === t.doctorId`. `RECEPTIONIST` iff `t.clinicId ∈ assignedClinicIds`. `canTransitionStatus` is true only for `ADMIN` and the assigned doctor. `canCancelAppointment` additionally admits the patient and assigned receptionist; the patient cutoff is applied separately by `appointment-policy` so "who may" and "when" stay independent.

---

## Pure: `src/common/pagination.ts` (FR-025)

```ts
export const DEFAULT_PAGE_SIZE = 20;

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export function toSkipTake(page: number, pageSize: number): { skip: number; take: number };
export function buildPage<T>(items: readonly T[], page: number, pageSize: number, total: number): Page<T>;
```

The 1..100 bound is asserted by `PaginationQueryDto` decorators so the global pipe rejects over-cap requests before any service runs; these helpers assume already-validated input.

---

## `src/common/time/clinic-time.ts` (FR-031)

The only module permitted to import `luxon`.

```ts
export function localMinutesToInstant(date: string, minutes: number, timezone: string): Date;
export function instantToLocalHhMm(instant: Date, timezone: string): string;
export function localCalendarDate(instant: Date, timezone: string): string;   // YYYY-MM-DD
export function isValidTimezone(timezone: string): boolean;
```

---

## `ClinicsService`

```ts
async create(input: CreateClinicInput, actor: AuthContext): Promise<ClinicView>
async update(clinicId: string, input: UpdateClinicInput): Promise<ClinicView>
async list(query: ListClinicsQuery): Promise<Page<ClinicView>>
async getById(clinicId: string): Promise<ClinicView>          // throws ClinicNotFoundError
async requireActive(clinicId: string): Promise<ClinicView>     // booking path
```

## `ReceptionistAssignmentsService`

```ts
async replaceAssignments(userId: string, clinicIds: readonly string[], actor: AuthContext): Promise<readonly string[]>
async listAssignments(userId: string): Promise<readonly string[]>
async assignedClinicIdsFor(auth: AuthContext): Promise<readonly string[]>   // [] unless RECEPTIONIST
```

`replaceAssignments` runs delete-then-insert inside `runInTransaction` and verifies the target user's role is `RECEPTIONIST`.

## `SchedulesService`

```ts
async createWindow(doctorId: string, input: CreateWindowInput): Promise<WindowView>   // overlap pre-check in tx
async deleteWindow(doctorId: string, windowId: string): Promise<void>
async getSchedule(doctorId: string): Promise<{ windows: WindowView[]; timeOff: TimeOffView[] }>
async createTimeOff(doctorId: string, input: CreateTimeOffInput): Promise<TimeOffView>
async deleteTimeOff(doctorId: string, timeOffId: string): Promise<void>
```

`createTimeOff` queries overlapping active appointments inside the same transaction as the insert and throws `TimeOffConflictsAppointmentsError` carrying the blocking rows (FR-005).

## `SlotsService`

```ts
async availableSlots(query: AvailableSlotsQuery): Promise<AvailableSlotsView>
```

Loads windows for the clinic + weekday, the doctor's time off, and the doctor's active appointments **across all clinics**, then delegates to `generateSlots`.

## `BookingLockService` (FR-012, FR-032)

Thin wrapper over the existing `DistributedLockService`.

```ts
async withSlotLock<T>(doctorId: string, startsAt: Date, work: () => Promise<T>): Promise<T>
```

Key `appointment:doctor:${doctorId}:slot:${startsAt.toISOString()}`; TTL from `APPOINTMENT_SLOT_LOCK_TTL_MS` (default 5000). Not acquired → throw `SlotAlreadyBookedError`. Lock store unreachable (`CacheStoreUnavailableError` / connectivity failure) → throw `BookingUnavailableError` mapping to `503`, never proceed. Release always runs in `finally` using the holder token.

## `AppointmentsService`

```ts
async book(input: BookAppointmentInput, auth: AuthContext): Promise<AppointmentView>
async list(query: ListAppointmentsQuery, auth: AuthContext): Promise<Page<AppointmentView>>
async getById(appointmentId: string, auth: AuthContext): Promise<AppointmentView>
async reschedule(appointmentId: string, startsAt: Date, auth: AuthContext): Promise<AppointmentView>
async cancel(appointmentId: string, reason: string, auth: AuthContext): Promise<AppointmentView>
async changeStatus(appointmentId: string, next: AppointmentStatus, auth: AuthContext): Promise<AppointmentView>
```

Every mutating method: resolve scope → check access predicate → check policy (cutoff / no-show timing) → `assertTransition` → `withSlotLock` (book and reschedule only) → `runInTransaction { re-validate availability, write appointment, insert AppointmentEvent }`. A Prisma `P2002` on either partial unique index is translated to `SlotAlreadyBookedError` or `PatientOverlapError`.

## `AppointmentHistoryService`

```ts
async record(tx: Prisma.TransactionClient, entry: NewAppointmentEvent): Promise<void>
async list(appointmentId: string, auth: AuthContext): Promise<readonly AppointmentEventView[]>
```

`record` **requires** a transaction client — it cannot be called outside a transaction, which is what makes "exactly one event per change" structurally true rather than merely intended.

---

## Domain errors

Each extends a module-local base implementing the existing `LocalizedDomainError` shape (`i18nKey`, `httpStatus`, `errorCategory`), matching `src/modules/auth/errors.ts`.

| Class | `i18nKey` | HTTP | Category |
|-------|-----------|------|----------|
| `ClinicNotFoundError` | `clinics.not_found` | 404 | `NOT_FOUND` |
| `ClinicNameTakenError` | `clinics.name_taken` | 409 | `CONFLICT` |
| `UserNotReceptionistError` | `clinics.user_not_receptionist` | 409 | `CONFLICT` |
| `DoctorNotFoundError` | `scheduling.doctor_not_found` | 404 | `NOT_FOUND` |
| `WindowOverlapError` | `scheduling.window_overlap` | 409 | `CONFLICT` |
| `TimeOffConflictsAppointmentsError` | `scheduling.time_off_conflicts_appointments` | 409 | `CONFLICT` |
| `AppointmentNotFoundError` | `appointments.not_found` | 404 | `NOT_FOUND` |
| `SlotNotBookableError` | `appointments.slot_not_bookable` | 400 | `VALIDATION_ERROR` |
| `SlotAlreadyBookedError` | `appointments.slot_already_booked` | 409 | `CONFLICT` |
| `PatientOverlapError` | `appointments.patient_overlap` | 409 | `CONFLICT` |
| `InvalidTransitionError` | `appointments.invalid_transition` | 409 | `CONFLICT` |
| `CutoffPassedError` | `appointments.cutoff_passed` | 403 | `FORBIDDEN` |
| `NoShowTooEarlyError` | `appointments.no_show_too_early` | 400 | `VALIDATION_ERROR` |
| `RescheduleImmutableFieldsError` | `appointments.reschedule_immutable_fields` | 400 | `VALIDATION_ERROR` |
| `BookingUnavailableError` | `appointments.booking_unavailable` | 503 | `SERVICE_UNAVAILABLE` |

`SERVICE_UNAVAILABLE` is the one new member of the filter's `ErrorCategory` union; the rest already exist.
