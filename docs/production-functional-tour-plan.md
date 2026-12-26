# Production functional tour plan

Step-by-step guide for exercising every live clinics-api scenario against the **production Compose** stack. Each scenario lists the actor, request, exact payload, expected HTTP result, and what should change in PostgreSQL, Redis, and RustFS.

This plan matches the running production package:

- API: `http://localhost:3000`
- RustFS S3 API: `http://localhost:9000`
- Business routes: `/api/v1/...`
- Health routes: `/health`, `/health/live`, `/health/ready`
- Catalog `/api/docs` is **off** in this production boot
- Demo routes (`/api/v1/demo/*`) are **not mounted** in production

Related reading: [`application-structure.md`](./application-structure.md), [`../README.md`](../README.md).

---

## 0. How to use this plan

1. Deploy and prepare accounts (sections 1–3).
2. Keep a scratch pad of IDs and tokens. Copy every UUID from the previous response. Do not invent `startsAt`; copy it from available-slots.
3. Run stages in order. Later stages depend on earlier IDs.
4. After each scenario, check the listed store expectations.
5. Login, register, and renew share a **5 requests / 60 seconds** bucket. Other business routes share **100 requests / 60 seconds**. If you receive `429`, wait for `Retry-After`.
6. Send `Authorization: Bearer <accessToken>` on every protected route.
7. Optional locale: `Accept-Language: ar` or `x-custom-lang: ar`.
8. Every response includes `X-Request-Id`. Production also sends Helmet header `X-Content-Type-Options: nosniff`.

Replace these placeholders as you go:

| Placeholder | Source |
| --- | --- |
| `ADMIN_TOKEN` | Admin login `tokens.accessToken` |
| `DOCTOR_TOKEN` | Treating doctor login |
| `DOCTOR2_TOKEN` | Untreated doctor login |
| `RECEPTIONIST_TOKEN` | Receptionist login |
| `PATIENT_TOKEN` | Tour patient login |
| `OTHER_PATIENT_TOKEN` | Other patient login |
| `PATIENT_ID` | Register or patient login `user.id` |
| `DOCTOR_ID` | Doctor login `user.id` |
| `DOCTOR2_ID` | Doctor2 login `user.id` |
| `RECEPTIONIST_ID` | Receptionist login `user.id` |
| `OTHER_PATIENT_ID` | Other patient login `user.id` |
| `CLINIC_ID` | Clinic create `id` |
| `WINDOW_ID` | Schedule create `id` |
| `TIME_OFF_ID` | Time-off create `id` |
| `TODAY_SLOT` | First future Saturday (or next open) `startsAt` |
| `SUNDAY_SLOT` | Sunday `09:00` `startsAt` |
| `SUNDAY_SLOT_2` | Sunday `09:30` `startsAt` |
| `MONDAY_SLOT` | Monday `09:00` `startsAt` |
| `MONDAY_SLOT_2` | Monday `09:30` `startsAt` |
| `APPT_TODAY_ID` | Today/visit appointment `id` |
| `APPT_SUNDAY_ID` | Sunday appointment `id` |
| `APPT_MONDAY_ID` | Monday appointment `id` |
| `RECORD_ID` | Medical record `id` |
| `PRESCRIPTION_ID` | Prescription `id` |
| `FOLLOW_UP_ID` | Follow-up `id` |
| `STORAGE_KEY` | Upload permission `storageKey` |
| `UPLOAD_URL` | Upload permission `uploadUrl` |
| `RADIOLOGY_ID` | Radiology attach `id` |
| `DIAGRAM_ID` | Diagram create `id` |

PowerShell note: use `curl.exe`, not `curl`. JSON bodies below are the source of truth. Escape quotes if you inline them.

---

## 1. Deploy the production stack

From `d:\Study\Projects\clinics-api`.

Production refuses placeholder JWT secrets, identical access/renewal secrets, `rustfsadmin` storage keys, and a missing `REDIS_PASSWORD`. Keep those values in gitignored `.env.prod`. Do not commit that file.

```powershell
docker compose --env-file .env.prod -p clinicsprod -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.prod -p clinicsprod -f docker-compose.prod.yml exec -T api npx prisma migrate deploy
```

The API never migrates or seeds at boot. Confirm:

```powershell
curl.exe -s http://localhost:3000/health
docker compose --env-file .env.prod -p clinicsprod -f docker-compose.prod.yml ps
```

Expected published ports: API `3000`, RustFS `9000`. Postgres, Redis, and the RustFS console stay unpublished.

---

## 2. Tour accounts

Production seed creates only the admin, and this image has no seed runner. Staff accounts were provisioned directly in Postgres because there is no HTTP route to create `DOCTOR`, `RECEPTIONIST`, or `ADMIN` users.

| Role | Email | Password | Notes |
| --- | --- | --- | --- |
| `ADMIN` | `admin@clinics.prod` | `ProdAdmin#30fd2b0e` | Provisioned |
| `DOCTOR` | `doctor@clinics.prod` | `ProdDoctor#9f85098d` | Treating doctor for the tour patient |
| `DOCTOR` | `doctor2@clinics.prod` | `ProdDoctor#9f85098d` | Never booked with the tour patient |
| `RECEPTIONIST` | `receptionist@clinics.prod` | `ProdRecept#6e9684e6` | Assigned in Stage 4 |
| `PATIENT` | `patient@clinics.prod` | `ProdPatient#94791c75` | Created by public register in Stage 3 |
| `PATIENT` | `other-patient@clinics.prod` | `ProdPatient#94791c75` | Used for cross-patient refusals |

If the stack was reset, re-provision staff before starting. Register the tour patient during the tour.

---

## 3. Inspect the stores

Postgres (pipe SQL so PowerShell does not strip quotes):

```powershell
'SELECT email, role, status FROM "User" ORDER BY email;' |
  docker compose --env-file .env.prod -p clinicsprod -f docker-compose.prod.yml exec -T postgres psql -U clinics -d clinics
```

Redis (`REDIS_PASSWORD` is in `.env.prod`):

```powershell
docker compose --env-file .env.prod -p clinicsprod -f docker-compose.prod.yml exec -T redis redis-cli -a YOUR_REDIS_PASSWORD --no-auth-warning KEYS "*"
```

API logs:

```powershell
docker compose --env-file .env.prod -p clinicsprod -f docker-compose.prod.yml logs api --tail 80
```

RustFS objects are listed later with the storage credentials from `.env.prod`. Unsigned browser/curl GET of a private object must fail.

Useful SQL after each stage:

```sql
SELECT email, role, status FROM "User" ORDER BY email;
SELECT id, "userId" FROM "AuthSession";
SELECT status, count(*) FROM "RenewalCredential" GROUP BY status;
SELECT name, phone, timezone, "isActive" FROM "Clinic";
SELECT "userId", "clinicId" FROM "ReceptionistClinicAssignment";
SELECT weekday, "startMinute", "endMinute", "slotMinutes" FROM "DoctorWorkingWindow";
SELECT id, status, "startsAt" FROM "Appointment" ORDER BY "startsAt";
SELECT type, "fromStatus", "toStatus" FROM "AppointmentEvent" ORDER BY "occurredAt";
SELECT "chiefComplaint", diagnosis, "lateEntry" FROM "MedicalRecord";
SELECT "revisionNumber", diagnosis FROM "MedicalRecordRevision";
SELECT status FROM "Prescription";
SELECT status, "recommendedDate", "linkedAppointmentId" FROM "FollowUp";
SELECT type FROM "FollowUpNotification" ORDER BY "emittedAt";
SELECT "requesterRole", resource, outcome FROM "ClinicalAccessAudit" ORDER BY "occurredAt";
SELECT "scanType", "storageKey", status, impression FROM "RadiologyRecord";
SELECT "testName", category FROM "DiagnosticDiagram";
```

---

## 4. Shared response contracts

Success bodies are resource JSON. Failures use one envelope:

```json
{
  "statusCode": 401,
  "message": "Your session is invalid or has expired. Please sign in again",
  "error": "AUTHENTICATION_ERROR",
  "timestamp": "2026-12-26T18:00:00.000Z",
  "path": "/api/v1/clinics"
}
```

Common categories: `VALIDATION_ERROR`, `AUTHENTICATION_ERROR`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

Out-of-scope clinical or appointment reads usually return **404**, not 403, so existence is not leaked. Role mismatches on role-gated writes return **403**.

Page envelope:

```json
{ "items": [], "page": 1, "pageSize": 20, "total": 0 }
```

---

## Stage 1 — Production probes and closed surfaces

### 1.1 Combined health

- **Actor:** anonymous
- **Request:** `GET /health`
- **Payload:** none
- **Expect:** `200`

```json
{
  "status": "healthy",
  "components": { "database": "up", "cacheLockStore": "up" }
}
```

- **Postgres:** `SELECT 1` succeeds
- **Redis:** `PING` succeeds
- **RustFS:** not checked by this probe

### 1.2 Liveness

- **Request:** `GET /health/live`
- **Expect:** `200` `{ "status": "ok" }`
- **Stores:** no dependency checks

### 1.3 Readiness

- **Request:** `GET /health/ready`
- **Expect:** `200`

```json
{
  "status": "ready",
  "components": { "database": "up", "cacheLockStore": "up" }
}
```

Compose uses this probe for the API healthcheck.

### 1.4 Catalog is closed

- **Request:** `GET /api/docs`
- **Expect:** `404`

```json
{
  "statusCode": 404,
  "message": "API documentation is not available.",
  "error": "NOT_FOUND"
}
```

Also closed: `/api/docs-json`, `/api/docs-yaml`.

### 1.5 Unauthenticated business route

- **Request:** `GET /api/v1/clinics`
- **Headers:** none
- **Expect:** `401` `AUTHENTICATION_ERROR`, message `Your session is invalid or has expired. Please sign in again`

### 1.6 Demo routes are absent

- **Request:** `GET /api/v1/demo/admin-only`
- **Expect:** `404` (route not mounted in production)

### 1.7 Store baseline

- **Postgres:** 26 public tables; users = admin, doctor, doctor2, receptionist, other-patient; clinics = 0
- **Redis:** empty except later rate-limit keys
- **RustFS:** bucket `clinics` exists and is empty

---

## Stage 2 — Validation, localization, and request identity

### 2.1 Invalid register body

- **Request:** `POST /api/v1/auth/register`
- **Headers:** `content-type: application/json`
- **Payload:**

```json
{
  "email": "not-an-email",
  "password": "short",
  "fullName": "",
  "phone": ""
}
```

- **Expect:** `400` `VALIDATION_ERROR` with localized field messages
- **Postgres:** no new `User`

### 2.2 Arabic login failure

Wait if Stage 3 already consumed the credential bucket.

- **Request:** `POST /api/v1/auth/login`
- **Headers:** `content-type: application/json`, `Accept-Language: ar`
- **Payload:**

```json
{
  "email": "admin@clinics.prod",
  "password": "wrong-password"
}
```

- **Expect:** `401`

```json
{
  "statusCode": 401,
  "message": "البريد الإلكتروني أو كلمة المرور غير صحيحة",
  "error": "AUTHENTICATION_ERROR"
}
```

English equivalent: `Invalid email or password`.

### 2.3 Request id echo

- **Request:** `GET /health`
- **Headers:** `X-Request-Id: 11111111-1111-4111-8111-111111111111`
- **Expect:** response header `X-Request-Id` equals the value you sent
- **Logs:** the same id appears on the JSON completion line

### 2.4 Unknown JSON field

- **Request:** `POST /api/v1/auth/login`
- **Payload:**

```json
{
  "email": "admin@clinics.prod",
  "password": "ProdAdmin#30fd2b0e",
  "extra": true
}
```

- **Expect:** `400` `VALIDATION_ERROR` because unknown fields are rejected

---

## Stage 3 — Register, login, session, renew

Credential routes are rate-limited. Do the five calls below, then wait 60 seconds before extra login/renew attempts.

### 3.1 Register the tour patient

- **Actor:** anonymous
- **Request:** `POST /api/v1/auth/register`
- **Payload:**

```json
{
  "email": "patient@clinics.prod",
  "password": "ProdPatient#94791c75",
  "fullName": "Tour Patient",
  "phone": "+201000000010"
}
```

- **Expect:** `201`

```json
{
  "user": {
    "id": "PATIENT_ID",
    "email": "patient@clinics.prod",
    "role": "PATIENT"
  },
  "tokens": {
    "accessToken": "<jwt>",
    "renewalToken": "<jwt>"
  }
}
```

Save `PATIENT_ID`. Register already returns tokens; you may still login in 3.2 if you want a fresh pair.

- **Postgres:** `User` role `PATIENT`, `PatientProfile`, `AuthSession`, `RenewalCredential` `ACTIVE`. Password is bcrypt cost 12. Raw tokens are not stored.

### 3.2 Login every role

`POST /api/v1/auth/login` for each account. Example admin payload:

```json
{
  "email": "admin@clinics.prod",
  "password": "ProdAdmin#30fd2b0e"
}
```

Doctor:

```json
{
  "email": "doctor@clinics.prod",
  "password": "ProdDoctor#9f85098d"
}
```

Doctor 2:

```json
{
  "email": "doctor2@clinics.prod",
  "password": "ProdDoctor#9f85098d"
}
```

Receptionist:

```json
{
  "email": "receptionist@clinics.prod",
  "password": "ProdRecept#6e9684e6"
}
```

Patient:

```json
{
  "email": "patient@clinics.prod",
  "password": "ProdPatient#94791c75"
}
```

Other patient:

```json
{
  "email": "other-patient@clinics.prod",
  "password": "ProdPatient#94791c75"
}
```

- **Expect:** `200`, same shape as register, with the matching role
- **Save:** each `accessToken`, `renewalToken`, and `user.id`
- **Postgres:** one new `AuthSession` and one `ACTIVE` renewal row per login
- **Redis:** `rl:cred:<client-ip>` members increase

If doctor2 and other-patient logins hit `429`, finish Stages 4–12 first, then return here after 60 seconds.

### 3.3 Current session

- **Request:** `GET /api/v1/auth/me`
- **Headers:** `Authorization: Bearer PATIENT_TOKEN`
- **Payload:** none
- **Expect:** `200`

```json
{
  "id": "PATIENT_ID",
  "email": "patient@clinics.prod",
  "role": "PATIENT",
  "sessionId": "<uuid>"
}
```

### 3.4 Duplicate register

- **Request:** `POST /api/v1/auth/register`
- **Payload:** same as 3.1
- **Expect:** `409` `An account with this email address already exists`

### 3.5 Renew rotates the credential

- **Request:** `POST /api/v1/auth/renew`
- **Payload:**

```json
{
  "renewalToken": "<patient renewalToken from 3.1 or 3.2>"
}
```

- **Expect:** `200`

```json
{
  "accessToken": "<new jwt>",
  "renewalToken": "<new jwt>"
}
```

Replace `PATIENT_TOKEN` and the stored patient renewal token with this pair.

- **Postgres:** old renewal row `ROTATED`, new row `ACTIVE`, same `sessionId`

### 3.6 Replay the old renewal token

- **Request:** `POST /api/v1/auth/renew`
- **Payload:** the **previous** patient renewal token from before 3.5
- **Expect:** `401` `Your session could not be renewed. Please sign in again`
- **Postgres:** that session’s `ACTIVE`/`ROTATED` renewal rows become `REVOKED`
- **Observed access-token behavior:** replay revokes the renewal lineage in Postgres. `/auth/me` with the access token issued in 3.5 can still succeed until that access token expires, because Redis session revocation is written on sign-out. After this scenario, login the patient again before later stages.

### 3.7 Suspended account cannot sign in

This is an operator check, not a public API. In Postgres set the other patient to `SUSPENDED`, then:

```json
{
  "email": "other-patient@clinics.prod",
  "password": "ProdPatient#94791c75"
}
```

- **Expect:** `401` generic invalid credentials
- Restore `status = 'ACTIVE'` before Stage 11 refusals

---

## Stage 4 — Clinics and receptionist assignment

### 4.1 Admin creates a clinic

- **Actor:** admin
- **Request:** `POST /api/v1/clinics`
- **Payload:**

```json
{
  "name": "Maadi Production Clinic",
  "addressLine": "12 Nile Street, Maadi",
  "phone": "+201111111111",
  "timezone": "Africa/Cairo"
}
```

- **Expect:** `201`

```json
{
  "id": "CLINIC_ID",
  "name": "Maadi Production Clinic",
  "addressLine": "12 Nile Street, Maadi",
  "phone": "+201111111111",
  "timezone": "Africa/Cairo",
  "isActive": true
}
```

- **Postgres:** one `Clinic` row

### 4.2 Duplicate clinic name

- **Payload:** same as 4.1
- **Expect:** `409` `A clinic with this name already exists.`

### 4.3 Patient cannot create a clinic

- **Actor:** patient
- **Payload:** same as 4.1 with a different name
- **Expect:** `403` `You do not have permission to perform this action`

### 4.4 Invalid timezone

- **Actor:** admin
- **Payload:**

```json
{
  "name": "Bad Zone Clinic",
  "addressLine": "12 Nile Street, Maadi",
  "phone": "+201111111111",
  "timezone": "Not/AZone"
}
```

- **Expect:** `400` `VALIDATION_ERROR`

### 4.5 List and read clinics

- **Request:** `GET /api/v1/clinics?page=1&pageSize=20`
- **Actor:** any authenticated role
- **Expect:** `200` page containing the new clinic
- **Request:** `GET /api/v1/clinics/CLINIC_ID`
- **Expect:** `200` clinic view
- **Request:** `GET /api/v1/clinics/00000000-0000-4000-8000-000000000000`
- **Expect:** `404` `Clinic not found.`

### 4.6 Admin updates the clinic

- **Request:** `PATCH /api/v1/clinics/CLINIC_ID`
- **Payload:**

```json
{
  "phone": "+201111111112"
}
```

- **Expect:** `200`, phone updated
- **Postgres:** `Clinic.phone = +201111111112`

Optional later check: `{ "isActive": false }` hides the clinic from default lists and stops new slot offers. Set it back to `true` before booking.

### 4.7 Assign the receptionist

- **Request:** `PUT /api/v1/receptionists/RECEPTIONIST_ID/clinics`
- **Actor:** admin
- **Payload:**

```json
{
  "clinicIds": ["CLINIC_ID"]
}
```

- **Expect:** `200`

```json
{
  "userId": "RECEPTIONIST_ID",
  "clinicIds": ["CLINIC_ID"]
}
```

- **Postgres:** `ReceptionistClinicAssignment`

### 4.8 Read assignments

- **Request:** `GET /api/v1/receptionists/RECEPTIONIST_ID/clinics`
- **Actor:** admin or that receptionist
- **Expect:** `200` with the same `clinicIds`
- **Actor:** patient
- **Expect:** `403`

### 4.9 Assigning a non-receptionist

- **Request:** `PUT /api/v1/receptionists/DOCTOR_ID/clinics`
- **Payload:** `{ "clinicIds": ["CLINIC_ID"] }`
- **Expect:** `400` or `404`/`409` with `Clinic assignments can only be granted to receptionists.`

---

## Stage 5 — Working windows, time off, available slots

Minutes are clinic-local. `540` = 09:00, `780` = 13:00, `1260` = 21:00, `1410` = 23:30.

Use Saturday evening only if those slots are still in the future. Otherwise book Sunday/Monday and skip “today” dashboard counts.

### 5.1 Doctor creates own Saturday window

- **Request:** `POST /api/v1/doctors/me/schedule`
- **Actor:** doctor
- **Payload:**

```json
{
  "clinicId": "CLINIC_ID",
  "weekday": "SATURDAY",
  "startMinute": 1260,
  "endMinute": 1410,
  "slotMinutes": 30
}
```

- **Expect:** `201`, `slotCount: 5`
- **Postgres:** `DoctorWorkingWindow`

### 5.2 Doctor creates Sunday window

```json
{
  "clinicId": "CLINIC_ID",
  "weekday": "SUNDAY",
  "startMinute": 540,
  "endMinute": 780,
  "slotMinutes": 30
}
```

- **Expect:** `201`, `slotCount: 8`

### 5.3 Admin creates Monday window for the doctor

- **Request:** `POST /api/v1/doctors/DOCTOR_ID/schedule`
- **Actor:** admin
- **Payload:**

```json
{
  "clinicId": "CLINIC_ID",
  "weekday": "MONDAY",
  "startMinute": 540,
  "endMinute": 780,
  "slotMinutes": 30
}
```

- **Expect:** `201`, `slotCount: 8`

### 5.4 Overlapping window

- **Payload:** same Saturday window again
- **Expect:** `409` `This working window overlaps an existing one.`

### 5.5 Invalid window

```json
{
  "clinicId": "CLINIC_ID",
  "weekday": "SATURDAY",
  "startMinute": 800,
  "endMinute": 700,
  "slotMinutes": 30
}
```

- **Expect:** `400` `VALIDATION_ERROR`

### 5.6 Patient cannot create a window

- **Actor:** patient
- **Request:** `POST /api/v1/doctors/me/schedule`
- **Expect:** `403`

### 5.7 Read schedule

- **Request:** `GET /api/v1/doctors/DOCTOR_ID/schedule`
- **Actor:** any authenticated role
- **Expect:** `200` `{ doctorId, windows, timeOff }`

### 5.8 Available slots

```text
GET /api/v1/doctors/DOCTOR_ID/available-slots?date=2026-12-26&clinicId=CLINIC_ID
GET /api/v1/doctors/DOCTOR_ID/available-slots?date=2026-12-27&clinicId=CLINIC_ID
GET /api/v1/doctors/DOCTOR_ID/available-slots?date=2026-12-28&clinicId=CLINIC_ID
```

Use the real current dates if you are not touring on 26 Dec 2026. Dates must be `YYYY-MM-DD`, not in the past, and within 90 days.

- **Expect:** `200`

```json
{
  "doctorId": "DOCTOR_ID",
  "clinicId": "CLINIC_ID",
  "date": "2026-12-27",
  "timezone": "Africa/Cairo",
  "slotMinutes": 30,
  "slots": [
    {
      "startsAt": "2026-12-27T07:00:00.000Z",
      "endsAt": "2026-12-27T07:30:00.000Z",
      "localStart": "09:00"
    }
  ]
}
```

Copy `startsAt` values into `TODAY_SLOT`, `SUNDAY_SLOT`, `SUNDAY_SLOT_2`, `MONDAY_SLOT`, `MONDAY_SLOT_2`.

### 5.9 Bad slot query

- **Request:** `GET /api/v1/doctors/DOCTOR_ID/available-slots?date=26-12-2026&clinicId=CLINIC_ID`
- **Expect:** `400` `VALIDATION_ERROR`

### 5.10 Temporary extra window, then delete

Create a Tuesday window as the doctor, save `WINDOW_ID`, then:

- **Request:** `DELETE /api/v1/doctors/me/schedule/WINDOW_ID`
- **Expect:** `204` empty body
- **Postgres:** that window row is gone

Admin delete path: `DELETE /api/v1/doctors/DOCTOR_ID/schedule/WINDOW_ID`

Do **not** delete the Saturday/Sunday/Monday windows used for booking.

---

## Stage 6 — Appointments

Patient cancel/reschedule cutoff is **120 minutes** before start. Book Sunday/Monday for cancel and reschedule tests. Use a still-future Saturday slot only for the same-day visit.

### 6.1 Patient books the visit slot

- **Request:** `POST /api/v1/appointments`
- **Actor:** patient
- **Payload:**

```json
{
  "doctorId": "DOCTOR_ID",
  "clinicId": "CLINIC_ID",
  "startsAt": "TODAY_SLOT"
}
```

If no Saturday slot remains, use Sunday `09:00` and treat that appointment as the visit appointment.

- **Expect:** `201`

```json
{
  "id": "APPT_TODAY_ID",
  "patientId": "PATIENT_ID",
  "doctorId": "DOCTOR_ID",
  "clinicId": "CLINIC_ID",
  "startsAt": "TODAY_SLOT",
  "endsAt": "<startsAt + 30m>",
  "status": "SCHEDULED",
  "cancellationReason": null,
  "timezone": "Africa/Cairo",
  "localStart": "2026-12-26 21:00"
}
```

- **Postgres:** `Appointment` `SCHEDULED`, `AppointmentEvent` `BOOKED`
- **Redis:** short lock `appointment:doctor:{DOCTOR_ID}:slot:{startsAt}` during the write, then released. Doctor dashboard generation key is bumped.

### 6.2 Receptionist books Sunday for the patient

- **Actor:** receptionist
- **Payload:**

```json
{
  "doctorId": "DOCTOR_ID",
  "clinicId": "CLINIC_ID",
  "startsAt": "SUNDAY_SLOT",
  "patientId": "PATIENT_ID"
}
```

- **Expect:** `201`, save `APPT_SUNDAY_ID`
- Receptionist booking without `patientId` fails validation/domain rules

### 6.3 Patient books Monday

```json
{
  "doctorId": "DOCTOR_ID",
  "clinicId": "CLINIC_ID",
  "startsAt": "MONDAY_SLOT"
}
```

- **Expect:** `201`, save `APPT_MONDAY_ID`

### 6.4 Double-book the same doctor slot

- **Payload:** same as 6.1
- **Expect:** `409` `This time slot has already been booked.`
- **Postgres:** still one active row for that doctor+start (partial unique index)

### 6.5 Slot list no longer offers the booked time

Re-run available-slots for that date. The booked `localStart` is gone.

### 6.6 Unbookable instant

```json
{
  "doctorId": "DOCTOR_ID",
  "clinicId": "CLINIC_ID",
  "startsAt": "2026-12-27T07:10:00.000Z"
}
```

- **Expect:** `409` or `400` with `This time is not available for booking.`

### 6.7 Doctor cannot book

- **Actor:** doctor
- **Payload:** any free slot
- **Expect:** `403`

### 6.8 List appointments

Patient:

```text
GET /api/v1/appointments?page=1&pageSize=20
```

Receptionist/admin **must** send a range:

```text
GET /api/v1/appointments?from=2026-12-26T00:00:00.000Z&to=2026-12-29T00:00:00.000Z&clinicId=CLINIC_ID
```

Optional filters: `status`, `doctorId`, `patientId`.

- **Expect:** `200` page of scoped appointments
- Patient sees only own rows
- Doctor sees own rows
- Receptionist sees assigned-clinic rows

### 6.9 Read one appointment and history

```text
GET /api/v1/appointments/APPT_TODAY_ID
GET /api/v1/appointments/APPT_TODAY_ID/history
```

- **Expect:** `200`. History events start with `BOOKED`
- Other patient reading `APPT_TODAY_ID` → `404` `Appointment not found.`

### 6.10 Reschedule Sunday

- **Request:** `PATCH /api/v1/appointments/APPT_SUNDAY_ID/reschedule`
- **Actor:** patient, receptionist, or admin
- **Payload:**

```json
{
  "startsAt": "SUNDAY_SLOT_2"
}
```

- **Expect:** `200`, `status: SCHEDULED`, new `startsAt`
- **Postgres:** `AppointmentEvent` `RESCHEDULED`

### 6.11 Reschedule cannot change doctor

```json
{
  "startsAt": "SUNDAY_SLOT",
  "doctorId": "DOCTOR2_ID"
}
```

- **Expect:** `400`/`409` `Only the time can be rescheduled. Cancel and book again to change doctor or clinic.`

### 6.12 Patient cancel inside the cutoff

If `APPT_TODAY_ID` starts in less than 120 minutes:

- **Request:** `PATCH /api/v1/appointments/APPT_TODAY_ID/cancel`
- **Payload:** `{ "reason": "Cannot attend" }`
- **Expect:** `409` `This appointment can no longer be changed online. Please contact the clinic.`

### 6.13 Patient cancels Monday

Monday is more than 120 minutes away.

- **Request:** `PATCH /api/v1/appointments/APPT_MONDAY_ID/cancel`
- **Payload:**

```json
{
  "reason": "Cannot attend Monday"
}
```

- **Expect:** `200`, `status: CANCELLED`
- **Postgres:** `AppointmentEvent` `CANCELLED`
- Monday `09:00` returns to available-slots

### 6.14 Empty cancel reason

```json
{ "reason": "" }
```

- **Expect:** `400` `VALIDATION_ERROR`

### 6.15 Illegal status jump

- **Request:** `PATCH /api/v1/appointments/APPT_TODAY_ID/status`
- **Actor:** doctor
- **Payload:** `{ "status": "COMPLETED" }` while still `SCHEDULED`
- **Expect:** `409` `This appointment cannot move to the requested state.`

Legal edges: `SCHEDULED` → `IN_PROGRESS` | `CANCELLED` | `NO_SHOW`; `IN_PROGRESS` → `COMPLETED`.

### 6.16 NO_SHOW too early

On a still-future `SCHEDULED` appointment:

```json
{ "status": "NO_SHOW" }
```

- **Expect:** `409` `An appointment cannot be marked as a no-show before it ends.`

Use a dedicated extra booking if you want to keep the visit appointment intact. After that appointment’s `endsAt`, the same payload succeeds and status becomes `NO_SHOW`.

---

## Stage 7 — Time off

Create time off only on a free interval. Booked appointments in the interval block the write.

### 7.1 Doctor time off on free Monday 09:30

- **Request:** `POST /api/v1/doctors/me/time-off`
- **Payload:**

```json
{
  "startsAt": "MONDAY_SLOT_2",
  "endsAt": "<MONDAY_SLOT_2 + 30 minutes>",
  "reason": "Conference"
}
```

- **Expect:** `201`, save `TIME_OFF_ID`
- Monday available-slots no longer include `09:30`
- **Postgres:** `DoctorTimeOff`

### 7.2 Time off overlapping a booked appointment

Use Sunday 09:30, which is now booked after 6.10:

```json
{
  "startsAt": "SUNDAY_SLOT_2",
  "endsAt": "<SUNDAY_SLOT_2 + 30 minutes>",
  "reason": "Should fail"
}
```

- **Expect:** `409` `Time off cannot be saved while appointments remain booked in this period.`

### 7.3 Admin time off and delete

- **Request:** `POST /api/v1/doctors/DOCTOR_ID/time-off` as admin, with a free interval
- **Delete:** `DELETE /api/v1/doctors/me/time-off/TIME_OFF_ID` as doctor, or admin sibling path
- **Expect delete:** `204`

Leave the Monday 09:30 block in place if you want slots to stay hidden.

---

## Stage 8 — Visit record, amendment, history

The visit appointment must be `IN_PROGRESS` or `COMPLETED`. Creation is allowed until 72 hours after visit end. Direct amendment is allowed until 24 hours after record creation.

### 8.1 Record before the visit starts

- **Request:** `POST /api/v1/medical-records`
- **Actor:** doctor
- **Payload:** use 8.2 body with `appointmentId = APPT_TODAY_ID` while status is still `SCHEDULED`
- **Expect:** `409` `This visit has not started or cannot be recorded.`

### 8.2 Start the visit and create the record

```text
PATCH /api/v1/appointments/APPT_TODAY_ID/status
```

```json
{ "status": "IN_PROGRESS" }
```

- **Expect:** `200`, `IN_PROGRESS`

Then `POST /api/v1/medical-records`:

```json
{
  "appointmentId": "APPT_TODAY_ID",
  "chiefComplaint": "Right knee pain after running",
  "diagnosis": "Patellofemoral irritation",
  "clinicalNotes": "Avoid deep squats for two weeks",
  "vitals": {
    "temperatureCelsius": 36.7,
    "systolicMmHg": 118,
    "diastolicMmHg": 76,
    "pulseBpm": 72,
    "respiratoryRatePerMin": 16,
    "oxygenSaturationPct": 98,
    "weightKg": 74.5,
    "heightCm": 176.0
  }
}
```

- **Expect:** `201`, save `RECORD_ID`
- **Postgres:** `MedicalRecord`, `lateEntry = false`

Vital bounds: temperature 25–45, systolic 50–300, diastolic 20–200, pulse 20–300, respiratory 4–80, oxygen 50–100, weight 0.2–500, height 20–260. Systolic must be greater than diastolic.

### 8.3 Duplicate record

- **Payload:** same as 8.2
- **Expect:** `409` `A clinical record already exists for this visit.`

### 8.4 Invalid vitals

Same as 8.2 with `"systolicMmHg": 70, "diastolicMmHg": 90` on a fresh appointment/record attempt.

- **Expect:** `400` `VALIDATION_ERROR`

### 8.5 Doctor2 cannot write a record for this visit

- **Actor:** doctor2
- **Expect:** `403` or `404` depending on appointment ownership. Doctor2 is not the appointment doctor.

### 8.6 Amend within 24 hours

- **Request:** `PATCH /api/v1/medical-records/RECORD_ID`
- **Payload:**

```json
{
  "diagnosis": "Patellofemoral pain syndrome"
}
```

- **Expect:** `200`, `revisionCount: 1`
- **Postgres:** live diagnosis updated; `MedicalRecordRevision` revision 1 keeps `Patellofemoral irritation`

Empty amend `{}` → `400`.

### 8.7 Addendum

- **Request:** `POST /api/v1/medical-records/RECORD_ID/addenda`
- **Payload:**

```json
{
  "body": "Home exercise sheet given"
}
```

- **Expect:** `201`, addendum listed on the record

### 8.8 Read record, revisions, history

```text
GET /api/v1/medical-records/RECORD_ID
GET /api/v1/medical-records/RECORD_ID/revisions
GET /api/v1/patients/PATIENT_ID/medical-history?page=1&pageSize=20
```

- **Doctor / admin / owning patient:** `200` with clinical fields
- **Receptionist history:** visit facts only, no diagnosis/notes/vitals
- **Other patient history:** `404` `Medical history not found.`
- **Doctor2 history:** `404` until that doctor has a non-cancelled appointment with the patient

Successful patient self-reads are **not** written to `ClinicalAccessAudit`. Staff reads and refused reads **are** written.

### 8.9 Complete the visit

```json
{ "status": "COMPLETED" }
```

- **Request:** `PATCH /api/v1/appointments/APPT_TODAY_ID/status`
- **Expect:** `200`, `COMPLETED`
- History events include two `STATUS_CHANGED` rows

### 8.10 Late-entry grant

Only after the 72-hour creation deadline. Admin:

- **Request:** `POST /api/v1/appointments/SOME_COMPLETED_APPOINTMENT_ID/late-entry-grant`
- **Payload:**

```json
{
  "reason": "Charting delayed by clinic outage"
}
```

- **Expect while still inside 72 hours:** `409` `A late-entry authorization is not required while still within the creation deadline.`
- **Expect after the deadline:** `201`, then doctor create succeeds with `lateEntry: true`
- Second grant → `409` `A late-entry authorization already exists for this visit.`

---

## Stage 9 — Prescriptions

### 9.1 Issue

- **Request:** `POST /api/v1/medical-records/RECORD_ID/prescriptions`
- **Actor:** doctor who owns the record
- **Payload:**

```json
{
  "closingNote": "Take with food",
  "items": [
    {
      "medicationName": "Ibuprofen",
      "dosage": "400mg",
      "frequency": "twice daily",
      "durationDays": 5,
      "instructions": "After meals"
    }
  ]
}
```

- **Expect:** `201`, save `PRESCRIPTION_ID`, status `ISSUED`
- **Postgres:** `Prescription` + `PrescriptionItem` position 0

Empty `items` → `400`.

### 9.2 Read and list

```text
GET /api/v1/prescriptions/PRESCRIPTION_ID
GET /api/v1/medical-records/RECORD_ID/prescriptions
```

- Patient, authoring doctor, admin: full prescription
- Assigned receptionist: may read prescriptions at the assigned clinic
- Other patient: `404` `Prescription not found.`

### 9.3 Cancel

- **Request:** `PATCH /api/v1/prescriptions/PRESCRIPTION_ID/cancel`
- **Actor:** authoring doctor or admin
- **Payload:**

```json
{
  "reason": "Patient reported stomach pain"
}
```

- **Expect:** `200`, `CANCELLED`
- Second cancel → `409` `This prescription has already been cancelled.`

If you still want an `ISSUED` prescription for dashboard/history screenshots, issue a second prescription and cancel only the second one. The happy-path issue in 9.1 is enough if you skip cancel until the end.

---

## Stage 10 — Follow-ups

### 10.1 Flag

- **Request:** `POST /api/v1/medical-records/RECORD_ID/follow-up`
- **Actor:** doctor
- **Payload:**

```json
{
  "timeframeDays": 7,
  "reason": "Reassess knee loading"
}
```

- **Expect:** `201`, save `FOLLOW_UP_ID`, `status: PENDING`
- `recommendedDate` is visit local date + 7 days (`2027-01-02` if the visit date is `2026-12-26`)
- **Postgres:** `FollowUp`, `FollowUpNotification` `CREATED`

Second flag on the same record → `409` `This visit already has an open follow-up.`

### 10.2 Pending queue

```text
GET /api/v1/follow-ups/pending?page=1&pageSize=20&clinicId=CLINIC_ID
```

- **Actors:** receptionist, admin, doctor
- **Patient:** `403`
- **Expect:** `200`, the pending item is listed

### 10.3 Read one

- **Request:** `GET /api/v1/follow-ups/FOLLOW_UP_ID`
- **Expect:** `200` for in-scope roles

### 10.4 Link to the Sunday appointment

- **Request:** `POST /api/v1/follow-ups/FOLLOW_UP_ID/link`
- **Actor:** receptionist, admin, or patient
- **Payload:**

```json
{
  "appointmentId": "APPT_SUNDAY_ID"
}
```

- **Expect:** `200` or `201`, `status: SCHEDULED`, `linkedAppointmentId = APPT_SUNDAY_ID`
- **Postgres:** `FollowUpNotification` `SCHEDULED`

Linking the other patient’s appointment → `409` `The appointment belongs to a different patient.`

### 10.5 Dismiss path (use a second visit if you already linked)

Dismiss only works from `PENDING`:

- **Request:** `PATCH /api/v1/follow-ups/FOLLOW_UP_ID/dismiss`
- **Actor:** doctor or admin
- **Payload:**

```json
{
  "reason": "Patient recovered"
}
```

- After 10.4 the follow-up is `SCHEDULED`, so dismiss returns `409` `This follow-up cannot move to the requested state.`
- To exercise dismiss, flag a follow-up on another completed visit and dismiss that one instead

### 10.6 Reminder job

There is no HTTP route. Every 5 minutes the API takes Redis lock `job:follow-up-reminders` and may insert `FollowUpNotification` `DUE_REMINDER` for pending items inside the 7-day lead window. Unique index prevents duplicates.

---

## Stage 11 — RustFS upload, confirm, radiology

Treating relationship: doctor upload/attach requires a non-cancelled appointment with that patient. Admin may upload for any patient. Receptionist upload requires a non-cancelled appointment at an assigned clinic. Patients cannot upload.

Allowed MIME: `image/jpeg`, `image/png`, `application/pdf`. Max size 50 MiB. Confirm checks size, declared MIME, **and** magic bytes.

### 11.1 Create a 16-byte JPEG on disk

```powershell
$jpeg = [byte[]](0xFF,0xD8,0xFF,0xE0,0x00,0x10,0x4A,0x46,0x49,0x46,0x00,0x01,0x00,0x00,0x00,0x00)
[IO.File]::WriteAllBytes("$env:TEMP\knee-xray.jpg", $jpeg)
```

PNG magic: `89 50 4E 47 0D 0A 1A 0A`. PDF magic: `%PDF`.

### 11.2 Issue upload permission

- **Request:** `POST /api/v1/storage/upload-permissions`
- **Actor:** treating doctor
- **Payload:**

```json
{
  "patientId": "PATIENT_ID",
  "category": "RADIOLOGY",
  "mimeType": "image/jpeg",
  "sizeBytes": 16,
  "displayName": "knee-xray.jpg"
}
```

- **Expect:** `201`

```json
{
  "uploadUrl": "http://localhost:9000/clinics/radiology/PATIENT_ID/<uuid>.jpg?...",
  "method": "PUT",
  "headers": {
    "Content-Type": "image/jpeg",
    "Content-Length": "16"
  },
  "storageKey": "radiology/PATIENT_ID/<uuid>.jpg",
  "displayName": "knee-xray.jpg",
  "expiresAt": "<now + 15 minutes>"
}
```

Save `STORAGE_KEY` and `UPLOAD_URL`. The signed host must be `localhost:9000`, not `rustfs:9000`.

- **Postgres:** no file row yet
- **RustFS:** no object yet

### 11.3 Direct PUT to RustFS

```powershell
curl.exe -s -i -X PUT "UPLOAD_URL" -H "Content-Type: image/jpeg" -H "Content-Length: 16" --data-binary "@$env:TEMP\knee-xray.jpg"
```

- **Expect:** `200` from RustFS
- **RustFS:** object `radiology/PATIENT_ID/<uuid>.jpg`, size 16
- Wrong `Content-Type` or size is rejected by the signed PUT

### 11.4 Confirm

- **Request:** `POST /api/v1/storage/files/confirm`
- **Payload:**

```json
{
  "storageKey": "STORAGE_KEY"
}
```

- **Expect:** `200`

```json
{
  "storageKey": "STORAGE_KEY",
  "category": "RADIOLOGY",
  "patientId": "PATIENT_ID",
  "mimeType": "image/jpeg",
  "sizeBytes": 16
}
```

- **Postgres:** still no radiology row. Confirm only verifies the object.

### 11.5 Attach radiology

- **Request:** `POST /api/v1/radiology-records`
- **Actor:** treating doctor or admin
- **Payload:**

```json
{
  "patientId": "PATIENT_ID",
  "storageKey": "STORAGE_KEY",
  "scanType": "XRAY",
  "bodyPart": "Right knee",
  "displayName": "knee-xray.jpg",
  "mimeType": "image/jpeg",
  "sizeBytes": 16,
  "impression": "No acute fracture"
}
```

- **Expect:** `201`, save `RADIOLOGY_ID`, `status: AVAILABLE`
- **Postgres:** `RadiologyRecord`. `storageKey` is unique.

`scanType` values: `XRAY`, `MRI`, `CT_SCAN`, `ULTRASOUND`.

### 11.6 Replace impression

- **Request:** `PATCH /api/v1/radiology-records/RADIOLOGY_ID/impression`
- **Payload:**

```json
{
  "impression": "Mild joint-space narrowing"
}
```

- **Expect:** `200`
- **Postgres:** live impression updated; `RadiologyImpressionRevision` keeps `No acute fracture`
- There is no public revisions list

### 11.7 List and download

- **Request:** `GET /api/v1/patients/PATIENT_ID/radiology-records?page=1&pageSize=20`
- **Actor:** owning patient, treating doctor, or admin
- **Expect:** `200`, each item includes `download.url` and `download.expiresAt`

```powershell
curl.exe -s -o "$env:TEMP\downloaded-knee.jpg" "DOWNLOAD_URL"
```

Downloaded bytes must match the uploaded JPEG.

Unsigned:

```powershell
curl.exe -s -i "http://localhost:9000/clinics/STORAGE_KEY"
```

- **Expect:** `403` (private bucket)

Other patient list → `404` `Radiology record not found.`

### 11.8 Archive and restore

```json
{ "status": "ARCHIVED" }
```

- **Request:** `PATCH /api/v1/radiology-records/RADIOLOGY_ID/status`
- **Expect:** `200`, `ARCHIVED`

```json
{ "status": "AVAILABLE" }
```

- **Expect:** `200`, `AVAILABLE`

### 11.9 Negative upload cases

Unsupported MIME:

```json
{
  "patientId": "PATIENT_ID",
  "category": "RADIOLOGY",
  "mimeType": "image/gif",
  "sizeBytes": 16,
  "displayName": "scan.gif"
}
```

- **Expect:** `400` `Only JPEG, PNG, and PDF files are allowed.`

Empty/too large:

```json
{
  "patientId": "PATIENT_ID",
  "category": "RADIOLOGY",
  "mimeType": "image/jpeg",
  "sizeBytes": 0,
  "displayName": "empty.jpg"
}
```

- **Expect:** `400` `The file is empty or larger than the allowed size.`

Patient upload permission → `403`.

Doctor2 upload for this patient → `404` `The file was not found.`

Confirm before PUT → `404` `The file was not found.`

Magic-byte mismatch: request permission with `sizeBytes` equal to a text file length, PUT the text bytes with `Content-Type: image/jpeg`, then confirm.

- **Expect:** `409` `The stored file does not match the declared type or size.`
- **RustFS:** the mismatched object remains; there is no cleanup route

Attach with another patient’s key prefix → `409`/`404` `This file cannot be attached to the patient.`

Attach the same key twice → `409` `This file is already attached to a radiology record.`

### 11.10 Lab-test category

Repeat 11.2–11.4 with `"category": "LAB_TEST"`. The key prefix is `lab_test/`. Confirm succeeds. There is **no** list, attach, or download route for lab files. That is the current contract.

### 11.11 Receptionist upload

After the patient has a non-cancelled appointment at the assigned clinic, receptionist upload permission succeeds. Before assignment or before any appointment, it returns `404`.

---

## Stage 12 — Diagnostic diagrams

`recordedAt` and line-chart `measuredAt` must be offset instants (`...Z` or `±HH:MM`) and must not be in the future. Line charts need `points`. Bar/radar charts need `items`. Radar needs at least 3 items. A top-level `referenceBand` is allowed only on `LINE_CHART`.

### 12.1 Line chart

- **Request:** `POST /api/v1/diagnostic-diagrams`
- **Actor:** treating doctor or admin
- **Payload:**

```json
{
  "patientId": "PATIENT_ID",
  "testName": "Fasting glucose",
  "category": "LINE_CHART",
  "unit": "mg/dL",
  "recordedAt": "2026-12-26T10:00:00.000Z",
  "referenceBand": { "lower": 70, "upper": 100 },
  "points": [
    { "measuredAt": "2026-12-20T08:00:00.000Z", "value": 92 },
    { "measuredAt": "2026-12-26T08:00:00.000Z", "value": 97 }
  ]
}
```

Use a `recordedAt` that is not in the future.

- **Expect:** `201`, save `DIAGRAM_ID`
- **Postgres:** `DiagnosticDiagram` + `LineChartPoint` values `92.0000`, `97.0000`

### 12.2 Bar chart

```json
{
  "patientId": "PATIENT_ID",
  "testName": "Lipid panel",
  "category": "BAR_CHART",
  "unit": "mg/dL",
  "recordedAt": "2026-12-26T10:05:00.000Z",
  "items": [
    {
      "label": "LDL",
      "value": 110,
      "referenceBand": { "lower": 0, "upper": 130 }
    },
    {
      "label": "HDL",
      "value": 52,
      "referenceBand": { "lower": 40, "upper": 80 }
    }
  ]
}
```

- **Expect:** `201`
- **Postgres:** `ChartItem` rows

### 12.3 Radar chart

```json
{
  "patientId": "PATIENT_ID",
  "testName": "Hormone panel",
  "category": "RADAR_CHART",
  "recordedAt": "2026-12-26T10:10:00.000Z",
  "items": [
    { "label": "TSH", "value": 2.1 },
    { "label": "T3", "value": 3.4 },
    { "label": "T4", "value": 1.2 }
  ]
}
```

- **Expect:** `201`

### 12.4 List

```text
GET /api/v1/patients/PATIENT_ID/diagnostic-diagrams?page=1&pageSize=20
GET /api/v1/patients/PATIENT_ID/diagnostic-diagrams?category=LINE_CHART
```

- **Expect:** `200` for patient, treating doctor, admin
- Doctor2 / other patient → `404`

### 12.5 Invalid datasets

Line chart with a future `measuredAt` → `400` `The chart data is not valid.`

Bar chart with top-level `referenceBand` → `400` `A reference band is only allowed on a line chart.`

Radar with two items → `400` `The chart data is not valid.`

Doctor2 create for this patient → `404`

There is no update or delete route.

---

## Stage 13 — Dashboards and Redis cache

### 13.1 Doctor day view

```text
GET /api/v1/dashboards/doctor/daily
GET /api/v1/dashboards/doctor/daily?date=2026-12-26
```

- **Actor:** doctor only. Admin/patient/receptionist → `403`
- **Expect:** `200` with `summary`, clinic groupings, current/upcoming appointments, missing records, `generatedAt`

After Stage 8, the visit date summary should include the completed visit.

Call the same dated URL twice within 60 seconds. The second `generatedAt` stays the same.

- **Redis:**
  - `dash:doctor:{DOCTOR_ID}:gen`
  - `dash:doctor:{DOCTOR_ID}:v:{generation}:scope:today` or `scope:date:YYYY-MM-DD`
  - copy TTL 60 seconds
- Appointment status changes bump the generation key so the next read misses

### 13.2 Admin analytics

```text
GET /api/v1/dashboards/admin/analytics?startDate=2026-12-26&endDate=2026-12-28
GET /api/v1/dashboards/admin/analytics?startDate=2026-12-26&endDate=2026-12-28&clinicId=CLINIC_ID
```

- **Actor:** admin
- **Expect:** `200` with `overall`, `clinics`, `doctors`, `popularStartTimes`, `generatedAt`

Immediate repeat keeps `generatedAt`. Then:

```text
GET /api/v1/dashboards/admin/analytics?startDate=2026-12-26&endDate=2026-12-28&forceRefresh=true
```

- **Expect:** new `generatedAt`
- **Redis:** `dash:admin:2026-12-26:2026-12-28:all` and/or `...:CLINIC_ID`, TTL 300 seconds

Doctor calling analytics → `403`

### 13.3 Bad analytics range

```text
GET /api/v1/dashboards/admin/analytics?startDate=2026-12-28&endDate=2026-12-26
```

- **Expect:** `400` `The end date must be on or after the start date.`

Range longer than 366 days → `400` `The date range must be 366 days or fewer.`

Unknown `clinicId` → `404` `Clinic not found.`

---

## Stage 14 — Clinical access audit query

### 14.1 Admin list

```text
GET /api/v1/admin/clinical-access-audits?page=1&pageSize=20
GET /api/v1/admin/clinical-access-audits?patientId=PATIENT_ID&outcome=REFUSED
GET /api/v1/admin/clinical-access-audits?resource=MEDICAL_HISTORY
```

Optional filters: `requesterId`, `resource`, `outcome=GRANTED|REFUSED`, `from`, `to` (ISO-8601).

- **Expect:** `200` page of:

```json
{
  "id": "<uuid>",
  "requesterId": "<uuid>",
  "requesterRole": "PATIENT",
  "subjectPatientId": "OTHER_PATIENT_ID",
  "resource": "MEDICAL_HISTORY",
  "resourceId": null,
  "outcome": "REFUSED",
  "occurredAt": "<iso>"
}
```

The payload never includes diagnosis, notes, or prescription text.

Audited resources: `MEDICAL_RECORD`, `MEDICAL_HISTORY`, `PRESCRIPTION`, `FOLLOW_UP`, `RADIOLOGY_RECORD`, `DIAGNOSTIC_DIAGRAM`.

### 14.2 Non-admin

- **Actor:** patient, doctor, receptionist
- **Expect:** `403`

### 14.3 Retention job

Daily job, Redis lock `job:clinical-audit-retention`, deletes rows older than `CLINICAL_AUDIT_RETENTION_YEARS` (default 7). No HTTP route.

---

## Stage 15 — Cross-role refusal matrix

Run these after the happy path exists.

| # | Actor | Request | Payload | Expect |
| --- | --- | --- | --- | --- |
| 15.1 | none | `GET /api/v1/auth/me` | none | `401` |
| 15.2 | patient | `POST /api/v1/clinics` | clinic create body | `403` |
| 15.3 | doctor | `POST /api/v1/appointments` | book body | `403` |
| 15.4 | patient | `PATCH /api/v1/appointments/APPT_TODAY_ID/status` | `{ "status": "IN_PROGRESS" }` | `403` |
| 15.5 | receptionist | `POST /api/v1/medical-records` | record body | `403` |
| 15.6 | patient | `POST /api/v1/storage/upload-permissions` | upload body | `403` |
| 15.7 | doctor2 | `POST /api/v1/storage/upload-permissions` | upload body for `PATIENT_ID` | `404` `The file was not found.` |
| 15.8 | doctor2 | `POST /api/v1/radiology-records` | attach body | `404` |
| 15.9 | doctor2 | `POST /api/v1/diagnostic-diagrams` | line chart body | `404` |
| 15.10 | other patient | `GET /api/v1/patients/PATIENT_ID/medical-history` | none | `404` |
| 15.11 | other patient | `GET /api/v1/patients/PATIENT_ID/radiology-records` | none | `404` |
| 15.12 | other patient | `GET /api/v1/appointments/APPT_TODAY_ID` | none | `404` |
| 15.13 | doctor | `GET /api/v1/dashboards/admin/analytics?startDate=2026-12-26&endDate=2026-12-28` | none | `403` |
| 15.14 | admin | `GET /api/v1/dashboards/doctor/daily` | none | `403` |
| 15.15 | patient | `GET /api/v1/admin/clinical-access-audits` | none | `403` |
| 15.16 | patient | `GET /api/v1/follow-ups/pending` | none | `403` |

---

## Stage 16 — Sign-out ends the session

Use a fresh receptionist login so earlier tokens stay available if you still need them.

### 16.1 Sign out

- **Request:** `POST /api/v1/auth/signout`
- **Headers:** `Authorization: Bearer <fresh receptionist access token>`
- **Payload:** none
- **Expect:** `200` `{ "signedOut": true }`
- **Redis:**
  - `auth:revoked:{accessJti}` until access-token expiry
  - `auth:revoked-session:{sessionId}` for the access TTL
- **Postgres:** that session’s `ACTIVE`/`ROTATED` renewal rows become `REVOKED`

### 16.2 Access token is dead

- **Request:** `GET /api/v1/auth/me` with the signed-out access token
- **Expect:** `401`

### 16.3 Renewal token is dead

- **Request:** `POST /api/v1/auth/renew`
- **Payload:** `{ "renewalToken": "<signed-out receptionist renewal token>" }`
- **Expect:** `401` `Your session could not be renewed. Please sign in again`

### 16.4 Other sessions survive

Admin `/auth/me` with the original admin token still returns `200` unless that admin session was also signed out.

### 16.5 Second sign-out

Repeat 16.1 with the already revoked access token.

- **Expect:** `401` from the guard, not a second success

---

## Stage 17 — Rate limits

### 17.1 Credential bucket

Send `POST /api/v1/auth/login` six times in one minute with any payload.

- **Expect:** first five are processed (`200` or `401`); the sixth is `429` `RATE_LIMITED` with `Retry-After` and `details.retryAfterSeconds`
- **Redis:** `rl:cred:<client-ip>`

### 17.2 Clinic bucket

This is optional and noisy. More than 100 business calls in 60 seconds yields `429`.

- **Redis:** `rl:clinic:<client-ip>`

Health routes are not limited.

---

## Stage 18 — Persistence after restart

```powershell
docker compose --env-file .env.prod -p clinicsprod -f docker-compose.prod.yml restart
```

Wait for `/health/ready`.

Then:

- `GET /api/v1/clinics/CLINIC_ID` still returns the clinic
- Radiology list still returns a working download URL
- Downloaded bytes still match
- Redis revocation keys survive if their TTL has not elapsed
- Named volumes keep Postgres, Redis AOF, and RustFS data

---

## 5. Store responsibility map

| Store | Written by this tour | Never stored here |
| --- | --- | --- |
| PostgreSQL | Users, profiles, sessions, renewal digests, clinics, assignments, windows, time off, appointments, events, records, revisions, addenda, prescriptions, follow-ups, notifications, audits, radiology metadata, diagram points/items | Raw JWTs, file bytes, dashboard copies |
| Redis | Rate-limit windows, booking locks, `auth:revoked:*`, `auth:revoked-session:*`, dashboard caches, job locks | Clinical notes, files |
| RustFS | Private objects `radiology/{patientId}/{uuid}.{jpg\|png\|pdf}` and `lab_test/...` | Metadata, permanent download URLs |
| API logs | JSON lines with `requestId`, method, route, status, duration | Passwords, raw tokens, clinical text |

---

## 6. What production does not expose

- Swagger UI, unless `API_DOCS_ENABLED=true`
- Demo validation/RBAC routes
- HTTP APIs to create staff users, suspend users, or send follow-up reminders
- Lab-test list/download
- File delete, radiology row delete, diagram update/delete
- Postgres/Redis host ports and the RustFS console

---

## 7. Suggested execution order

1. Stage 1 probes  
2. Stage 3.1–3.3 register/login/me  
3. Stage 4 clinics and assignment  
4. Stage 5 windows and slots  
5. Stage 6 booking, conflict, reschedule, cancel  
6. Stage 7 time off  
7. Stage 8 visit record  
8. Stage 9 prescriptions  
9. Stage 10 follow-ups  
10. Stage 11 RustFS and radiology  
11. Stage 12 diagrams  
12. Stage 13 dashboards  
13. Stage 14 audit query  
14. Stage 2 localization leftovers and Stage 15 refusal matrix  
15. Stage 3.5–3.6 renew/replay, then re-login  
16. Stage 16 sign-out  
17. Stage 17–18 limits and restart

Keep Saturday/Sunday/Monday windows until booking is finished. Use remaining free slots for extra negative cases so the main visit appointment stays intact.
