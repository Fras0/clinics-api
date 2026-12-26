# Contract: Internal Services

**Feature**: `008-dashboards-analytics`

Pure files import neither Nest nor Prisma. Services own I/O. Signatures are the test surface for `/speckit-tasks`. HTTP fields are defined in the sibling contracts and are not repeated here.

## `dashboard-dates.ts`

| Function | Behavior |
|---|---|
| `isRealCalendarDate(value: string): boolean` | `YYYY-MM-DD` and that civil date exists. `2026-02-31` is false. No timezone |
| `inclusiveDayCount(start: string, end: string): number` | Civil-day difference plus one. `2024-01-01` through `2024-12-31` is 366. `2024-01-01` through `2025-01-01` is 367 |
| `compareCalendarDates(a: string, b: string): number` | Negative when `a` is before `b` |

## `dashboard-day.ts`

`assembleDoctorDay(input: DoctorDayInput): DoctorDayView`

`DoctorDayInput` carries clinics (id, name, timezone, isActive), windows (clinicId, weekday, startMinute, endMinute, slotMinutes), appointments (id, patientId, patientName, clinicId, startsAt, endsAt, status, hasClinicalRecord), `now`, optional `requestedDate`, and `deadlineHours`.

The function applies research Decision 4 and returns the view in [data-model.md](../data-model.md). It does not read a clock itself. Callers pass `now`.

## `dashboard-utilization.ts`

| Function | Behavior |
|---|---|
| `availableMinutes(input): number` | Whole consultations on each date in range, after time-off overlap, including elapsed slots. Invalid local times contribute 0. Research Decision 3 |
| `roundPercent(numerator: number, denominator: number): number \| null` | `null` when `denominator` is 0. Otherwise tenths via `Math.round((numerator * 1000) / denominator) / 10` |
| `rankStartTimes(rows: { time: string; count: number }[]): { time: string; count: number }[]` | Count descending, time ascending, length at most 10 |
| `orderDoctors(rows): DoctorRow[]` | Utilization descending, `null` last, then name, then id |

`availableMinutes` takes windows, time off, the clinic timezone, and the inclusive date list. It does not query.

Pinned cases live in `test/unit/dashboard-utilization.spec.ts`:

- 09:00–12:00, 30-minute slots, time off 09:00–10:00, three 30-minute non-cancelled visits → available 120, booked 90, utilization 75
- A cancelled visit adds 0 booked minutes. A no-show adds its duration
- A 20-minute remainder after the last whole slot adds 0
- Time off that covers part of a slot removes that slot
- The same time off is not applied a second time when two clinic totals are added
- Two clinics publishing the same 180 minutes both contribute, so the practice available total is 360
- `roundPercent(1, 3)` is `33.3`. `roundPercent(2, 3)` is `66.7`. `roundPercent(0, 0)` is `null`
- Booked 110 over available 100 is `110`

## `doctor-day-cache.ts`

`DoctorDayCache`

| Method | Behavior |
|---|---|
| `read(doctorId, scope): Promise<DoctorDayView \| null>` | Loads `dash:doctor:{id}:gen` (missing → 0) and the scoped copy. Returns `null` on miss. On `CacheStoreUnavailableError`, returns `null` so the caller calculates |
| `write(doctorId, scope, view): Promise<void>` | Stores the view at the current generation with TTL 60. Swallows store-unavailable |
| `bump(doctorId): Promise<void>` | `incrementBy` on the gen key. Swallows store-unavailable. Does not delete old copies; they expire and are unreachable under the new generation |

`scope` is `today` or `date:YYYY-MM-DD`.

## `admin-analytics-cache.ts`

`AdminAnalyticsCache`

| Method | Behavior |
|---|---|
| `read(scope): Promise<AdminReviewView \| null>` | Key `dash:admin:{start}:{end}:{clinicId\|all}`. Miss or store-unavailable → `null` |
| `write(scope, view): Promise<void>` | TTL 300. Swallows store-unavailable |
| `invalidate(scope): Promise<void>` | `del` of that key. Swallows store-unavailable. Called only when `forceRefresh` is true, before calculate |

## `admin-analytics.query.ts`

`loadVisitAggregates(db, scope): Promise<VisitAggregate[]>`

Parameterized `Prisma.sql` only. Caller strings are bound parameters, never interpolated. Returns per `(clinicId, doctorId, status)` the visit count and, for non-cancelled statuses, booked minutes. A companion `loadPopularStartTimes` returns `{ time, count }` rows already limited by the SQL `ORDER BY count DESC, time ASC` with a wider limit (the pure ranker still caps at 10, so the SQL limit is a safety bound of 50).

Coarse `startsAt` bounds are computed in the service with `localMinutesToInstant` at minute 0 of `startDate` and minute 1440 of `endDate`, expanded by 14 hours so every clinic zone is covered, then the SQL local-date predicate drops the padding.

## Services

`DoctorDayService.getDay(doctorId, query, now)`

1. Validate the range-independent date via the DTO (already done).
2. `cache.read`. On hit, return it.
3. Load windows, clinics, and the padded appointments (medical record id only).
4. `assembleDoctorDay`.
5. `cache.write` and return. A write failure still returns the view.

`AdminAnalyticsService.getReview(query, now)`

1. Resolve `clinicId` or throw `ClinicNotFoundError`.
2. If `endDate < startDate`, throw `RangeInvertedError`. If `inclusiveDayCount > 366`, throw `RangeTooLongError`.
3. If `forceRefresh`, `cache.invalidate`.
4. Else `cache.read` and return a hit.
5. Load aggregates, windows, time off. Assemble with the pure functions. Active clinics with no rows are still emitted on a practice-wide review.
6. `cache.write` and return.

## Invalidation call sites

After the transaction commits, `DoctorDayCache.bump(appointment.doctorId)` from:

- `AppointmentsService.book`
- `AppointmentsService.reschedule`
- `AppointmentsService.cancel`
- `AppointmentsService.changeStatus`
- `MedicalRecordsService` create (the assigned doctor). Amendments and addenda do not bump

`AppointmentsModule` and `MedicalRecordsModule` import `DashboardsModule` for `DoctorDayCache`. `DashboardsModule` does not import them.

## Errors (`errors.ts`)

| Class | HTTP | `i18nKey` | `errorCategory` |
|---|---|---|---|
| `RangeInvertedError` | 400 | `dashboards.range_inverted` | `VALIDATION_ERROR` |
| `RangeTooLongError` | 400 | `dashboards.range_too_long` | `VALIDATION_ERROR` |
| `ClinicNotFoundError` | 404 | `dashboards.clinic_not_found` | `NOT_FOUND` |

The filter resolves `errors.${i18nKey}`.
