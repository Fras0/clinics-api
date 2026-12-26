# Data Model: Dashboards & Clinic Analytics

**Feature**: `008-dashboards-analytics` | **Date**: 2026-11-23 | **Spec**: [spec.md](./spec.md)

No new Prisma model, enum, or migration. The screens are derived views plus two Redis key families. Field rules below are the contract between the pure functions and the HTTP layer. HTTP shapes are in [contracts/](./contracts/).

## Rows read, never written

### Appointment (existing)

Used for counts, the queue, booked minutes, cancellation, and popular start times.

| Column | Use |
|---|---|
| `id` | Queue and missing-record identity |
| `patientId` | Distinct-patient counts. Admin review does not return it |
| `doctorId` | Owner of the doctor day; grouping key for utilization |
| `clinicId` | Timezone and clinic block |
| `startsAt`, `endsAt` | `timestamptz`. Local date via the clinic timezone. Booked minutes are `endsAt - startsAt` for every status except `CANCELLED` |
| `status` | `SCHEDULED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `NO_SHOW` |

A visit belongs to the clinic-local calendar date of `startsAt`.

### MedicalRecord (existing)

Only the existence of a row for `appointmentId`. Queries select `id` and no clinical column. A row present means `hasClinicalRecord: true` and the visit is absent from every missing-record list.

Deadline instant = `Appointment.endsAt + MEDICAL_RECORD_CREATION_DEADLINE_HOURS`. "Not passed" means `now <= deadline`.

### DoctorWorkingWindow (existing)

| Column | Use |
|---|---|
| `doctorId`, `clinicId` | Scope |
| `weekday` | Matches `localWeekday(appliedDate, clinic.timezone)` |
| `startMinute`, `endMinute`, `slotMinutes` | Whole consultations only. Remainder ` (end - start) % slotMinutes` is ignored |

Overlap is enforced per clinic, not across clinics. Two clinics may publish the same clock time. Both count as available minutes (research Decision 3).

### DoctorTimeOff (existing)

Doctor-wide `[startsAt, endsAt)`. A consultation is removed when its interval overlaps that range. Time off outside a window removes nothing. The practice total uses the already-reduced per-clinic minutes and does not subtract the time-off duration again.

### Clinic (existing)

`name` (unique), `timezone` (IANA), `isActive`. A deactivated clinic is still named on a doctor day when the naming rule matches. On a practice-wide review it appears when it has at least one visit in the range. It always appears when the administrator asked for that id.

### Profiles (existing)

`PatientProfile.fullName` is the only patient attribute on the doctor day. `DoctorProfile.fullName` is the doctor name on the admin review. Profiles are required for those roles by Phase 1; a missing profile is a data fault and the read fails closed with a logged error rather than inventing a name.

## Derived view: Doctor's Day

Not stored. One object per read.

| Field | Rule |
|---|---|
| `clinics[]` | One entry per named clinic: `clinicId`, `clinicName`, `timezone`, `date` (the applied local date). Order: `clinicName` ascending, then `clinicId` |
| `summary.total` | Count of included visits |
| `summary.remaining` | `SCHEDULED` |
| `summary.inProgress` | `IN_PROGRESS` |
| `summary.completed` | `COMPLETED` |
| `summary.cancelled` | `CANCELLED` |
| `summary.noShow` | `NO_SHOW` |
| `summary.distinctPatients` | Distinct `patientId` among included visits |
| `summary.distinctPatientsSeen` | Distinct `patientId` among included visits that are `IN_PROGRESS` or `COMPLETED` |
| `currentAppointment` | `IN_PROGRESS` with earliest `startsAt`, or `null` |
| `additionalOpenAppointments` | Every other `IN_PROGRESS`, `startsAt` ascending |
| `upcomingAppointments` | `SCHEDULED`, `startsAt` ascending |
| `missingRecords` | Included visits that are `IN_PROGRESS` or `COMPLETED` and have no clinical record, `startsAt` ascending |
| `stillOpenRecords` | The doctor's other `IN_PROGRESS` or `COMPLETED` visits with no record whose deadline has not passed. Order: deadline ascending, then `startsAt` |
| `pastDeadlineCount` | Count of the doctor's other such visits whose deadline has passed. Not listed |
| `generatedAt` | Instant the body was calculated |

Identity: `total = remaining + inProgress + completed + cancelled + noShow`.

A visit is in exactly one of: `currentAppointment`, `additionalOpenAppointments`, `upcomingAppointments`, or counts only (`COMPLETED`, `CANCELLED`, `NO_SHOW`). A completed visit with no record is also in `missingRecords`.

Included visits when `date` is omitted: `localCalendarDate(startsAt, clinic.timezone)` equals that clinic's today. When `date` is present: that local date equals the query date.

Named clinics: a window on the applied weekday, or at least one included visit. Otherwise the clinic is absent.

### Queue entry

`appointmentId`, `patientId`, `patientName`, `clinicId`, `clinicName`, `startsAt`, `endsAt`, `status`, `hasClinicalRecord`, `awaitingStart`.

`awaitingStart` is true only for `SCHEDULED` when `startsAt <= now`.

### Missing-record entry

`appointmentId`, `patientId`, `patientName`, `clinicId`, `clinicName`, `startsAt`, `status`, `recordingDeadline`, `pastDeadline`.

A selected-day row with `pastDeadline: true` is not also included in `pastDeadlineCount`.

## Derived view: Clinic Activity Review

Not stored.

| Field | Rule |
|---|---|
| `startDate`, `endDate` | Echo of the query. Inclusive clinic-local dates |
| `clinicId` | Echo, or `null` when the review is practice-wide |
| `generatedAt` | Instant the body was calculated |
| `overall` | Volume, cancellation rate, utilization for the whole scope |
| `clinics[]` | One block per clinic in scope, `clinicName` ascending, then `clinicId` |
| `doctors[]` | One row per doctor with published minutes or at least one visit in scope |
| `popularStartTimes[]` | At most 10 `{ time, count }` |

### Volume block

`total`, `scheduled`, `inProgress`, `completed`, `cancelled`, `noShow`. The five states sum to `total`. Cancelled visits stay in `total`. A clinic with no visits sends zeros. `cancellationRate` is `null` when `total` is 0, otherwise `roundPercent(cancelled, total)`.

### Utilization

`bookedMinutes`, `availableMinutes`, `utilization`. `utilization` is `null` when `availableMinutes` is 0. It may be greater than 100. Practice and clinic rates use summed minutes, not the mean of doctor rates.

Doctor row order: numeric `utilization` descending, `null` after every number, then `doctorName` ascending, then `doctorId`.

A doctor with neither published minutes nor a visit in scope is omitted. Suspended users are not filtered out when they still have windows or visits.

### Popular start times

Local `HH:mm` of `startsAt` at the visit's clinic. `CANCELLED` excluded. Order: `count` descending, then `time` ascending. Length at most 10. Ties do not add an eleventh row. Fewer than ten distinct times returns only those times. Zero non-cancelled visits returns `[]`.

### Which clinics appear

| Request | Clinics in `clinics[]` |
|---|---|
| Practice-wide | Every `isActive` clinic, plus any deactivated clinic that has a visit in the range |
| `clinicId` set | That clinic only, active or not |

## Redis keys

| Key | TTL | Value |
|---|---|---|
| `dash:doctor:{doctorId}:gen` | none | Integer generation. `incrementBy` creates it |
| `dash:doctor:{doctorId}:v:{gen}:scope:today` | 60s | Doctor-day JSON for the omitted-date read at that generation |
| `dash:doctor:{doctorId}:v:{gen}:scope:date:{YYYY-MM-DD}` | 60s | Doctor-day JSON for that calendar date at that generation |
| `dash:admin:{startDate}:{endDate}:{clinicId\|all}` | 300s | Admin-review JSON |

Copies are never shared across doctors, dates, ranges, or clinic filters. The doctor counter and the admin keys are independent.

`bump` runs only after the appointment or medical-record transaction has committed. A rolled-back write does not bump. `bump` and cache reads swallow store-unavailable errors (research Decision 2).

## Indexes

No new index. Doctor-day reads filter `Appointment.doctorId` plus a `startsAt` range (`@@index([doctorId, startsAt])`). Admin aggregates filter `clinicId` plus a coarse `startsAt` range (`@@index([clinicId, startsAt])`) and then the local date in SQL.
