# Phase 0 Research: Dashboards & Clinic Analytics

**Feature**: `008-dashboards-analytics` | **Date**: 2026-11-23 | **Spec**: [spec.md](./spec.md)

This document resolves every technical unknown in the Technical Context of [plan.md](./plan.md). Each decision records what was chosen, why, and what was rejected.

---

## Decision 1 — Both screens are derived. PostgreSQL gains no dashboard table

**Decision**: Do not add a model, enum, or migration. The doctor day and the clinic review are computed from rows that already exist:

| Fact | Source |
|---|---|
| Visit state, start, end, patient, doctor, clinic | `Appointment` |
| Whether a clinical record exists, and nothing else about it | `MedicalRecord` presence (`appointmentId` unique) |
| Published consultations | `DoctorWorkingWindow` |
| Time off | `DoctorTimeOff` (`startsAt` inclusive, `endsAt` exclusive, doctor-wide) |
| Clinic name, timezone, active flag | `Clinic` |
| Patient name | `PatientProfile.fullName` |
| Doctor name | `DoctorProfile.fullName` |

The recording deadline is the existing `MEDICAL_RECORD_CREATION_DEADLINE_HOURS` (default 72), added to `Appointment.endsAt`. This feature does not change that setting.

**Rationale**: FR-030 forbids a new retained business record. FR-026 forbids writes. Constitution II already holds the visit and schedule invariants. A snapshot table would drift from those rows and would need its own invalidation story.

**Alternatives considered**:

- **A daily snapshot row written when a visit changes.** Rejected. It is a new retained record, and a missed write would show a stale day that the spec says must match on the next read.
- **A materialized view refreshed on a timer.** Rejected. The doctor-day rule is "the next read after a change matches", which a timer cannot promise, and the admin rule already allows five minutes of age without a new database object.

---

## Decision 2 — Doctor freshness is a per-doctor generation counter; admin freshness is a separate 5-minute copy

**Decision**:

Doctor day:

- Counter key `dash:doctor:{doctorId}:gen`, integer, no TTL, created by `CacheService.incrementBy` (missing key starts at 0).
- Copy key `dash:doctor:{doctorId}:v:{gen}:scope:{today\|date:YYYY-MM-DD}`, TTL 60 seconds, value the JSON body including `generatedAt`.
- A read loads the counter, then the copy for that counter. A miss calculates and stores. `today` and a named date are different copies.
- After `AppointmentsService.book`, `reschedule`, `cancel`, and `changeStatus` commit, and after `MedicalRecordsService` creates a record, call `DoctorDayCache.bump(doctorId)`. That is the assigned doctor on the appointment. One bump covers every cached date, which satisfies "each affected day" without listing dates.
- `bump` catches `CacheStoreUnavailableError`, logs it, and does not fail the booking or the clinical-record write.
- A read that cannot reach Redis calculates and returns, and does not throw. That is FR-027 and SC-012.

Admin review:

- Key `dash:admin:{startDate}:{endDate}:{clinicId\|all}`, TTL 300 seconds.
- `forceRefresh=true` deletes that key, calculates, and stores the new body. A refused caller never reaches this code (`@Roles('ADMIN')` returns `403` first), so a non-admin cannot discard the copy (FR-012).
- Visit and schedule writes do not delete admin keys. Age up to 5 minutes is what FR-025 allows.
- Redis failure on read or delete calculates and returns.

Window and time-off edits do not bump the doctor counter. FR-007 lists visit changes and new clinical records only. A new window can take up to 60 seconds to appear in the named-clinic list. Admin utilization can show the previous windows until the copy expires or the caller passes `forceRefresh=true` (FR-023, FR-025).

**Rationale**: The omitted-date view and a reschedule touch an open set of date keys. Incrementing one counter makes every old copy unreachable without a key scan. `CacheService` already exposes `get`, `set` with TTL, `del`, and `incrementBy`. Tags would need a set of keys the current client does not maintain. Sharing one counter with the admin review would make a single booking discard a 5-minute aggregate the spec allows to stay.

**Alternatives considered**:

- **Delete `dash:doctor:{id}:*` on each write.** Rejected. The current `CacheService` has no scan, and a scan on the booking path couples latency to key count.
- **Invalidate only the two dates a reschedule touches.** Rejected as the only mechanism. The `today` scope has no single date, and a missed key would serve a stale day inside the 60-second window, which FR-007 forbids.
- **Fail the booking when Redis cannot increment.** Rejected. Booking already has its own fail-closed lock. A dashboard copy is not that lock. FR-027 says a missing copy must not hide the day, and FR-026 says this feature does not change visit writes.

---

## Decision 3 — Admin visit facts are aggregated in PostgreSQL; available minutes stay a pure function

**Decision**: `admin-analytics.query.ts` runs one parameterized `Prisma.sql` query. The coarse bound is `startsAt >= earliest` and `startsAt < latest`, where those instants cover the calendar range in every clinic timezone in scope (minus 14 hours through plus 14 hours around the UTC date bounds). The precise predicate is `(a."startsAt" AT TIME ZONE c.timezone)::date` between the two calendar dates. The query groups by clinic, doctor, and status, and returns counts plus booked minutes (`EXTRACT(EPOCH FROM (endsAt - startsAt)) / 60`) for rows whose status is not `CANCELLED`. A second grouped query returns non-cancelled local start times (`to_char(..., 'HH24:MI')`) with counts; the pure ranker keeps the top 10.

Available minutes are not in that query. `dashboard-utilization.ts` walks `DoctorWorkingWindow` and `DoctorTimeOff` for the doctors who have a window in scope or a visit in the aggregate. For each calendar date and each window whose weekday matches `localWeekday(date, clinic.timezone)`:

- Emit consultations `[startMinute, startMinute + slotMinutes)` while `start + slotMinutes <= endMinute`. The trailing remainder is dropped.
- Convert each consultation with `localMinutesToInstant`. If that throws because the local time does not exist, the consultation counts as 0.
- Drop a consultation whose half-open interval overlaps a time-off interval `[startsAt, endsAt)`.
- Elapsed consultations on a past date are kept.

Practice and per-clinic utilization are `roundPercent(sum booked, sum available)` for that scope. Per-doctor figures use the same sums for the requested scope (one clinic, or all clinics in the review). Adding clinic totals does not subtract time off again: each clinic's available minutes already had overlapping consultations removed.

Cross-clinic windows that cover the same clock time are both counted. The scheduling schema enforces overlap only inside one clinic, and FR-019 defines the practice total as the sum of available minutes. A doctor published 09:00–12:00 at two clinics contributes 360 available minutes to the practice total and 180 to each clinic.

**Rationale**: Prisma `groupBy` cannot convert `timestamptz` into a clinic-local date. Doing that conversion in Node would load every visit in the year. SC-006 allows 3 seconds for that review. The window table is small (doctors × weekdays), so slot math stays unit-testable and does not need SQL. Time off is doctor-wide; removing it inside each clinic's slot walk is what "do not subtract the same time off twice" means.

**Alternatives considered**:

- **Filter clinic-local dates only in Node.** Rejected for the year review. Acceptable for the doctor day, which loads one doctor's visits, and that path stays on Prisma `findMany` (Decision 4).
- **Deduplicate overlapping cross-clinic windows in the practice total.** Rejected. FR-019 says the practice rate is the sum of booked minutes over the sum of available minutes. Deduping would make the practice total smaller than the sum of the clinic blocks.
- **A new GIN or expression index on the local date.** Rejected for this phase. The existing `(clinicId, startsAt)` index plus the coarse `startsAt` bound is the access path. An expression index can wait until a review misses 3 seconds on real volume.

---

## Decision 4 — The doctor day is assembled in memory from one doctor's rows

**Decision**: `dashboard-day.ts` is a pure function. The service loads:

- The doctor's working windows and their clinics.
- Appointments for that doctor whose `startsAt` falls in a ±48 hour pad around `now` when no date is passed, or in the ±14 hour pad around the chosen calendar date. The pure function keeps a visit only when `localCalendarDate(startsAt, clinic.timezone)` is the applied date.
- For the missing-record lists, appointments of that doctor with status `IN_PROGRESS` or `COMPLETED` and no `MedicalRecord`, limited to those whose deadline has not passed, plus a count of the rest. The selected day's own missing rows come from the day set, including rows already past the deadline.

Applied dates:

- No `date` query: each clinic's applied date is its current local date. A visit counts when its start falls on that clinic's today.
- `date` present: that calendar date is applied at every clinic.

A clinic is named when the doctor has a window whose weekday matches the applied date at that clinic, or a counted visit there. Deactivated clinics are still named when that rule matches. Named clinics are ordered by `Clinic.name`, then id.

Counts are one set across every counted visit, even when two clinics are on different local dates. `currentAppointment` is the `IN_PROGRESS` visit with the earliest `startsAt`, or `null`. Other `IN_PROGRESS` visits are `additionalOpenAppointments`. `upcomingAppointments` are `SCHEDULED`, earliest start first. `awaitingStart` is true only when status is `SCHEDULED` and `startsAt <= now`.

`hasClinicalRecord` is a boolean. The query selects `MedicalRecord.id` only.

**Rationale**: One doctor has a bounded day. The clarification on 2026-11-23 fixed which clinics are named. Combining clinics that are on different "todays" into one summary matches FR-003 (one set of counts) and FR-002 (each clinic's own date is reported).

**Alternatives considered**:

- **One summary block per clinic.** Rejected. FR-003 defines a single total that equals the five state counts.
- **Naming every clinic in the practice.** Rejected by the clarification. A doctor with no window and no visit at a clinic does not see that clinic's date.

---

## Decision 5 — Rates are integer tenths, rounded half away from zero

**Decision**: `roundPercent(numerator, denominator)` returns `null` when `denominator` is 0. Otherwise it computes `Math.round((numerator * 1000) / denominator) / 10`. Inputs are non-negative. For positive numbers `Math.round` is half away from zero, which is the spec's rule. Examples the tests pin: `2/10 → 20`, `1/3 → 33.3`, `2/3 → 66.7`, `90/120 → 75`, booked above available may exceed `100`.

JSON numbers do not preserve a trailing `.0`. Clients compare at one decimal place. `20` and `20.0` are the same value.

**Rationale**: Binary floats make `2/3 * 100` ugly. Scaling to tenths before rounding matches the published examples in FR-016 and the assumptions.

**Alternatives considered**:

- **A string `"33.3"`.** Rejected. Every other numeric field in this API is a JSON number. The one-decimal rule is about the value, not the spelling of `20.0`.

---

## Decision 6 — Authorization stays on the existing guards. This feature does not audit

**Decision**:

- `GET /dashboards/doctor/daily` is `@Roles('DOCTOR')`. Any other role receives `403` and `auth.forbidden` from `RolesGuard`. There is no `doctorId` parameter. `forbidNonWhitelisted` rejects one if a caller sends it.
- `GET /dashboards/admin/analytics` is `@Roles('ADMIN')`. Any other role receives the same `403`. The service is not called, so the admin copy is left in place.
- A clinic UUID that matches no row is `404` and `dashboards.clinic_not_found`. A deactivated clinic that exists returns `200`.
- Neither route is decorated for clinical audit. The responses omit clinical content. FR-030.

A doctor calling the doctor route always receives their own `auth.userId`. The integration test that "a different doctor is refused" seeds two doctors and asserts each response contains only that caller's visits.

**Rationale**: Phase 2 already proved role denial as `403` and non-disclosure of someone else's record as `404`. Here there is no record id to hide on the doctor route. The admin clinic id is the caller's own filter, and an administrator is allowed to know whether a clinic exists.

**Alternatives considered**:

- **`404` for a receptionist opening the doctor day.** Rejected. There is no object whose existence would leak. `RolesGuard` already returns `403` for the wrong role.
- **Writing a clinical-access row because the day shows patient names.** Rejected. Those names are already on the doctor's own appointments. FR-030 says this feature does not write audit entries. Patient names are absent from the admin review.
