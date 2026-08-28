# Quickstart: Validating Clinical Records, Prescriptions & Follow-ups

**Feature**: `006-clinical-records-followups` | **Branch**: `006-clinical-records-followups`

How to run this feature and prove it works. Scenarios map to the spec's success criteria; contract details live in [contracts/](./contracts/) and schema details in [data-model.md](./data-model.md) rather than being repeated here.

## Prerequisites

- Node.js 24 (`>=24.0.0 <25.0.0`) and npm
- Docker running — Testcontainers starts real `postgres:16` and `redis:7` instances
- Repository dependencies installed: `npm ci`

The integration suite provisions its own containers, so no local PostgreSQL or Redis is required.

## Setup

```bash
npm ci
npx prisma generate
```

Add the four new variables to your `.env` (all have defaults, so this is only needed to override them):

```bash
MEDICAL_RECORD_CREATION_DEADLINE_HOURS=72
MEDICAL_RECORD_AMENDMENT_WINDOW_HOURS=24
FOLLOW_UP_REMINDER_LEAD_DAYS=7
CLINICAL_AUDIT_RETENTION_YEARS=7
```

Apply the migration against a running database:

```bash
npm run db:migrate:dev
npm run db:seed
```

## Verification gates

Run these in order. All four must pass before the feature is considered complete (Constitution, Development Workflow & Quality Gates).

```bash
npm run typecheck      # tsc --noEmit, zero errors
npm run lint           # no new suppressions
npm test               # unit project — pure logic, fast
npm run test:integration   # Testcontainers — the real guarantees
```

The unit project should be green well before the integration project exists, since Constitution IV requires the pure decision modules to be specified by failing tests first.

## Scenario walkthroughs

Each scenario is written as a manual `curl` sequence for exploratory checking, and is also the shape of the corresponding automated test. Obtain tokens by logging in as seeded accounts with `POST /api/v1/auth/login`.

### 1. Record a visit and read it back (US1, US2 — SC-002, SC-003)

**Setup**: a doctor with an appointment they have started (`IN_PROGRESS`).

```bash
curl -X POST http://localhost:3000/api/v1/medical-records \
  -H "Authorization: Bearer $DOCTOR_TOKEN" -H 'Content-Type: application/json' \
  -d '{"appointmentId":"'$APPT'","chiefComplaint":"Persistent dry cough","vitals":{"pulseBpm":72}}'
```

**Expect**: `201`, with unsupplied vitals returned as `null` rather than `0`.

Then confirm each rule in turn:

| Attempt | Expected |
|---|---|
| Same appointment again | `409 medicalRecords.already_recorded` |
| Record against a `SCHEDULED` appointment | `409 medicalRecords.visit_not_recordable` |
| Body with no `chiefComplaint` | `400 validation.medicalRecords.chief_complaint_required` |
| Body with `"pulseBpm": 900` | `400 validation.vitals.out_of_range` |
| Body with `"bloodGlucose": 5.4` | `400` — unknown property rejected, proving FR-005b at the boundary |
| Another doctor recording it | `403` |

Reading it back as the patient returns full content; as a receptionist, `404`.

### 2. Amend inside the window, append after it (US1 — SC-005)

Amend the diagnosis immediately, then re-read `GET /medical-records/:id/revisions`: exactly one revision holding the *previous* content, with `revisionNumber: 1`.

To exercise the closed window without waiting 24 hours, either set `MEDICAL_RECORD_AMENDMENT_WINDOW_HOURS=0` for a run, or in the automated test back-date the record's `createdAt` directly. Then:

- `PATCH` the record → `409 medicalRecords.amendment_window_closed`
- `POST` an addendum → `201`, and the record now returns it in `addenda` with the original content untouched

**SC-005 check**: amend three times, then confirm the three revisions plus the current record reconstruct all four versions in order.

### 3. The access matrix (US2 — SC-001)

This is the feature's highest-risk surface and deserves the most attention. With two patients, two doctors (one treating each patient), a receptionist, and an administrator, request `GET /patients/:id/medical-history` as every actor:

| Requester | Expected |
|---|---|
| Patient A on their own history | `200`, full clinical content |
| Patient A on patient B's history | `404` — must not distinguish "no such patient" from "not yours" |
| Treating doctor | `200`, including other doctors' entries |
| Untreating doctor | `404` |
| Administrator | `200` |
| Receptionist (assigned clinic) | `200` but **non-clinical only** — assert `chiefComplaint`, `diagnosis`, `clinicalNotes`, `vitals`, and `prescriptions` are all absent from the payload, not merely null |

The receptionist assertion is the one most easily got wrong: a view that returns the fields with null values still leaks that a diagnosis was recorded.

Also verify paging: `?pageSize=101` → `400`, rejected rather than clamped.

### 4. Prescription atomicity (US3 — SC-006)

Issue a valid two-item prescription (`201`), then attempt each invalid variant and, after each, query the database directly for `PrescriptionItem` rows to confirm none were created:

- `"items": []` → `400 validation.prescriptions.items_required`
- an item with `durationDays: 0` → `400`
- an item missing `dosage` → `400`
- a valid first item followed by an invalid second → `400`, **and neither item persisted**

The last case is the one that matters: it proves rejection is all-or-nothing rather than per-item.

Then cancel with a reason and confirm the prescription is still fully readable with all items intact and its reason recorded.

### 5. Follow-up lifecycle (US4 — SC-008, SC-009)

Flag a follow-up 14 days out, then walk the state machine:

| Attempt | Expected |
|---|---|
| Flag a second follow-up on the same visit | `409 followUps.already_open` |
| `timeframeDays: 0` or `-5` | `400` |
| Receptionist reads `/follow-ups/pending` | Only their assigned clinics, soonest first |
| Patient reads `/follow-ups/pending` | `403` |
| Receptionist links an appointment for the same patient and doctor | `200`, status `SCHEDULED`, gone from the queue |
| Patient links an appointment with a *different* doctor | `403 followUps.patient_substitution_forbidden` |
| Receptionist links a different doctor **with** a reason | `200`, reason retained |
| Link again to the now-scheduled follow-up | `409 followUps.invalid_transition` |
| Receptionist dismisses a pending follow-up | `403` — clinical judgment, doctors and admins only |
| Recommending doctor dismisses it with a reason | `200`, status `CANCELLED` |

**FR-029 check**: cancel the linked appointment through the existing `PATCH /appointments/:id/cancel`, then re-read the pending queue — the follow-up must be back, `PENDING`, and flagged `overdue` if its date has passed.

**Overdue check (FR-027)**: back-date a pending follow-up's `recommendedDate` and confirm it still appears with `"overdue": true` rather than being hidden.

### 6. Due reminders (SC-012)

Do not wait on the cron. Call the service directly with an explicit clock:

```typescript
const emitted = await reminders.emitDueReminders(new Date('2026-09-03T09:00:00Z'));
```

Assert:

- A follow-up recommended for 2026-09-10 with a 7-day lead emits exactly one `DUE_REMINDER`.
- Calling `emitDueReminders` again with a later `now` emits **nothing more** — the partial unique index, not application state, is what prevents it.
- A follow-up already `SCHEDULED` or `CANCELLED` at its lead time emits nothing.
- A follow-up that returns to `PENDING` after its reminder was emitted still emits nothing further.
- Two concurrent `emitDueReminders` calls produce exactly one reminder per follow-up — run them with `Promise.all`, mirroring how Phase 2 proved single occupancy.

### 7. Audit completeness (SC-011)

For each of the following, count `ClinicalAccessAudit` rows before and after:

| Access | Expected entries |
|---|---|
| Patient reads their own history successfully | **0** — the FR-034 exception |
| Patient A attempts patient B's history (`404`) | **1**, `outcome: REFUSED` |
| Treating doctor reads a history | **1**, `GRANTED` |
| Receptionist reads a prescription | **1**, `GRANTED` |
| Untreating doctor attempts a record (`404`) | **1**, `REFUSED` |

Exactly one entry per auditable access, never two, is the assertion — a page of history issuing several queries must still produce a single entry.

To check the fail-closed behavior of Decision 5, make the audit insert fail (revoke the table or stub the service to throw) and confirm the clinical read answers `503 clinicalAudit.unavailable` rather than returning data unlogged.

### 8. Database-level guarantees

These must be exercised **against the database directly**, bypassing the service layer — otherwise the test proves only that application code is careful, not that the constraint exists where Constitution II requires it.

```sql
-- Vitals CHECK (FR-005a)
UPDATE "MedicalRecord" SET "pulseBpm" = 900 WHERE id = '…';      -- must raise
-- One record per visit (FR-003)
INSERT INTO "MedicalRecord" (…, "appointmentId") VALUES (…, '<existing>');  -- must raise
-- One open follow-up per visit (FR-024)
INSERT INTO "FollowUp" (…, "recordId", "status") VALUES (…, '<existing>', 'PENDING');  -- must raise
-- At-most-once due reminder (FR-031b)
INSERT INTO "FollowUpNotification" ("followUpId", "type") VALUES ('<existing>', 'DUE_REMINDER');  -- must raise
```

### 9. Localization (SC-010)

Repeat any failing request with `Accept-Language: ar` and confirm the message is Arabic, not an untranslated key:

```bash
curl -X POST http://localhost:3000/api/v1/medical-records \
  -H "Authorization: Bearer $DOCTOR_TOKEN" -H 'Accept-Language: ar' \
  -H 'Content-Type: application/json' -d '{"appointmentId":"'$APPT'"}'
```

`npm test` already fails on any EN/AR gap via `i18n-parity.spec.ts`, so this is a spot-check of wording rather than of coverage.

## Performance spot-checks

| Criterion | Check |
|---|---|
| SC-004 | Seed a patient with 5 years of visits; every history page under 3 s |
| SC-007 | Prescription retrieval under 3 s |
| SC-008 | A flagged follow-up appears in the pending queue within 1 s |

Confirm the history and queue queries use the intended indexes with `EXPLAIN ANALYZE` — `(patientId, createdAt DESC)` for history and `(clinicId, status, recommendedDate)` for the queue. An unexpected sequential scan here is the most likely cause of a missed target as data grows.

## Definition of done

- [ ] `npm run typecheck`, `npm run lint`, `npm test`, and `npm run test:integration` all green
- [ ] Every scenario above verified, including the direct-to-database constraint checks
- [ ] Migration reviewed for the nine `CHECK` constraints and two partial unique indexes, since Prisma cannot regenerate them
- [ ] Every new message key present in all four i18n catalogs
- [ ] No update or delete path exists for revisions, addenda, notifications, or audit entries
