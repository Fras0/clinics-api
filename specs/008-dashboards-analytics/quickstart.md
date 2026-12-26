# Quickstart: Validating Dashboards & Clinic Analytics

**Feature**: `008-dashboards-analytics` | **Branch**: `008-dashboards-analytics`

How to prove this feature works. Request shapes live in [contracts/](./contracts/). Derived fields and Redis keys live in [data-model.md](./data-model.md).

## Prerequisites

- Node.js 24 (`>=24.0.0 <25.0.0`) and npm
- Docker running. Testcontainers starts `postgres:16` and `redis:7`
- `npm ci` already done

No new environment variable. The clinical-record deadline stays `MEDICAL_RECORD_CREATION_DEADLINE_HOURS` (default 72).

## Setup

```bash
npm ci
npx prisma generate
```

## Automated proof

Unit project, red first for the pure files:

```bash
npm test -- --testPathPattern=dashboard
```

Integration project, against real Postgres and Redis:

```bash
npm run test:integration -- --testPathPattern=doctor-day|admin-analytics
```

`npm test` and `npm run test:integration` remain the full gates. `test/unit/i18n-parity.spec.ts` fails if a new key is missing in either language.

## What the suites must show

### Doctor day

Seed one doctor and the visit mix from the spec: 5 completed, 1 in progress, 4 scheduled, 1 cancelled, 1 no-show, across 10 patients of whom 6 have an in-progress or completed visit.

`GET /api/v1/dashboards/doctor/daily?date=YYYY-MM-DD` as that doctor returns `total` 12, `remaining` 4, `inProgress` 1, `completed` 5, `cancelled` 1, `noShow` 1, `distinctPatients` 10, `distinctPatientsSeen` 6. The six state figures sum to `total`.

The in-progress visit is `currentAppointment`. The four scheduled visits are `upcomingAppointments` in start order. Completed, cancelled, and no-show visits are not in those lists. A scheduled visit whose start is already past has `awaitingStart: true`.

A receptionist, a patient, and an administrator receive `403`. A second doctor receives only their own visits. A `doctorId` query parameter receives `400`.

Clinic naming: a Tuesday window and no visit at Clinic A, a Tuesday visit and no window at Clinic B, neither at Clinic C. The Tuesday response names A and B and omits C. A deactivated clinic that still has a matching window is still named.

The JSON has no `chiefComplaint`, `diagnosis`, `clinicalNotes`, or `vitals`.

### Missing records

On the selected date, an in-progress visit and a completed visit with no clinical record both appear in `missingRecords`, earliest start first. A completed visit that already has a record does not. Scheduled, cancelled, and no-show visits do not.

A completed visit on another date, still inside the recording deadline, with no record, appears in `stillOpenRecords` and not in `missingRecords`. A visit on another date past the deadline increments `pastDeadlineCount` and is not listed. A selected-date visit past the deadline stays in `missingRecords` with `pastDeadline: true` and does not increment the count.

Creating the clinical record and reading again removes that visit from the missing lists.

### Freshness

With Redis up, two reads inside 60 seconds and no visit change may share `generatedAt`. Changing a visit's status, rescheduling it, booking it, cancelling it, or creating its clinical record makes the next read match the new rows and carry a new `generatedAt`.

`DoctorDayCache` unit tests: a store that throws `CacheStoreUnavailableError` on read still lets the service return a calculated body, and `bump` does not throw.

### Admin review

As an administrator, `GET /api/v1/dashboards/admin/analytics?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`.

Pin these fixtures:

- 2 cancelled out of 10 → `cancellationRate` 20. Zero visits → rate `null` and volume 0.
- 1 of 3 cancelled → `33.3`. 2 of 3 → `66.7`.
- Window 09:00–12:00, 30-minute slots, time off 09:00–10:00, three non-cancelled 30-minute visits → `availableMinutes` 120, `bookedMinutes` 90, `utilization` 75. A cancelled visit does not add booked minutes. A no-show does.
- A doctor with booked minutes and no published minutes → `utilization` `null` and the booked minutes still present.
- Booked minutes above available minutes → utilization above 100.
- Two active clinics, one with no visits → both blocks, the quiet one zeroed, ordered by name. A deactivated clinic with visits in the range is included. A deactivated clinic with none is omitted unless `clinicId` asks for it.
- Unknown `clinicId` → `404` and `dashboards.clinic_not_found`.
- End before start → `400` and `dashboards.range_inverted`. Inclusive length 367 → `400` and `dashboards.range_too_long`. `2026-02-31` → `400`.

A doctor, receptionist, and patient receive `403`. The stored admin copy is unchanged.

Within 5 minutes, a second read without `forceRefresh=true` may keep the previous `generatedAt` after a new booking. `forceRefresh=true` returns figures that include that booking.

The JSON has no `patientId` or `patientName`.

Popular times: non-cancelled starts only, at most 10, busier first, earlier `HH:mm` first on a tie.

## Manual check

Start the dev dependencies and the API, then sign in as a seeded doctor and as the seeded administrator. The same paths and status codes as above apply. Use the bodies in the contracts as the expected shape.
