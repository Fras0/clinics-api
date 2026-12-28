# Clinics API — Postman user tour

Manual walkthrough of every route that exists today, with the file-storage path written out in full. Base URL for business routes is `http://localhost:3000/api/v1`. The health probe is the only route outside that prefix: `http://localhost:3000/health`.

Today's calendar note: the seed doctor works **Mondays only**, 09:00–13:00, clinic timezone `Africa/Cairo` (UTC+2). The next bookable Monday after 14 Nov 2026 is **2026-11-16**. Do not invent the UTC instant yourself. Ask the slots endpoint and copy `startsAt` from the response.

---

## 1. What is finished and what is not

`PLAN.md` still says Phase 4 is next. That line is stale. Specs `001` through `007` are implemented in `src/` and their task lists are checked off. Two leftover checkboxes are manual walkthroughs that were never recorded (`specs/003` task T035, `specs/004` task T024). The code for those features is in the app; this tour is that walkthrough.

### Finished and testable in Postman

| Area | What you can exercise |
| --- | --- |
| Foundation | Health probe (Postgres + Redis), localized validation errors, demo fault envelope |
| Users and auth | Register a patient, login, renew, `GET /auth/me`, sign-out (token is then rejected) |
| RBAC | `GET /demo/admin-only` succeeds for admin and returns 403 for every other role |
| Clinics | Create, list, get, patch. Admin assigns a receptionist to clinics |
| Schedules | Doctor or admin creates and deletes a weekly window and a time-off block. Anyone authenticated can read a doctor's schedule and available slots |
| Appointments | Book, list, get, reschedule, cancel, status changes, history |
| Clinical records | Create a record on an in-progress visit, amend, addendum, read one record, revisions, patient history. Admin late-entry grant exists but only applies after the 72-hour creation deadline |
| Prescriptions | Issue, read one, list on a record, cancel |
| Follow-ups | Flag, pending queue, link to a later appointment, dismiss, read one |
| Object storage | Presigned upload permission, direct `PUT` to RustFS, confirm. JPEG, PNG, and PDF. Categories `RADIOLOGY` and `LAB_TEST` |
| Radiology | Attach a confirmed radiology object, replace impression, archive and restore, list with a fresh download URL |
| Diagnostic diagrams | Create a line, bar, or radar chart. List, optionally filtered by category |

### Built on purpose, with no HTTP route

These behaviors exist and are covered by automated tests. Postman cannot call them as their own endpoints.

- Follow-up reminder emission is an in-process job. There is no "send reminder" route.
- Impression history is written on every replace. There is no public revisions list for radiology.
- Clinical access audit rows are written for staff reads of history, prescriptions, radiology, and diagrams. There is no audit-query route.
- A lab-test file can be uploaded and confirmed. Nothing lists it or issues a download URL. That is the current contract, not a missing button.
- An uploaded radiology file that was never attached stays in the bucket. There is no cleanup route.

### Not built yet

Phase 5 and Phase 6 from `PLAN.md` have no spec folder, no module, and no route.

| Planned spec | Missing capability |
| --- | --- |
| SPEC-050 | Doctor daily dashboard (`GET /dashboards/doctor/daily`) |
| SPEC-051 | Admin clinic analytics (`GET /dashboards/admin/analytics`) |
| SPEC-060 | Swagger at `/api/docs`, rate limiting, a production `Dockerfile`, and an API container in Compose |

Also absent, and called out as out of scope by the radiology spec:

- Streaming file bytes through the Node process. The client talks to RustFS directly.
- DICOM, multipart or resumable uploads, thumbnails, image processing, antivirus.
- Deleting an object or a radiology row.
- Updating or deleting a diagnostic diagram.
- Server-rendered chart images.
- Billing, pharmacy stock, SMS, or WhatsApp.
- `GET /health` does not check RustFS. Storage failure shows up when you ask for an upload URL or a download link (`503`, message key `storage.unavailable`).

---

## 2. Start the stack

You need **Node.js 24** (`node -v` must be `v24.x`) and **Docker Desktop running**.

Open a terminal in `d:\Study\Projects\clinics-api`.

### 2.1 Install and generate the client

```powershell
node -v
npm ci
npx prisma generate
```

### 2.2 Environment file

`.env` already has the database, Redis, JWT, and seed values this tour uses. Storage settings have the same defaults in code, so the API will boot without extra lines, as long as RustFS is on port 9000 with `rustfsadmin` / `rustfsadmin`.

If you want the file to show them explicitly, append the block from `.env.example`:

```text
STORAGE_ENDPOINT=http://localhost:9000
STORAGE_PUBLIC_ENDPOINT=http://localhost:9000
STORAGE_REGION=us-east-1
STORAGE_BUCKET=clinics
STORAGE_ACCESS_KEY=rustfsadmin
STORAGE_SECRET_KEY=rustfsadmin
STORAGE_FORCE_PATH_STYLE=true
STORAGE_PRESIGN_EXPIRY_SECONDS=900
STORAGE_MAX_FILE_SIZE_BYTES=52428800
STORAGE_CORS_ORIGINS=http://localhost:3000
```

`NODE_ENV` must stay `development`. Production boot refuses the `rustfsadmin` password.

### 2.3 Containers

```powershell
docker compose up -d
docker compose ps
```

Wait until all three are healthy:

| Container | Image | What it is | Host address |
| --- | --- | --- | --- |
| `clinics-pg` | `postgres:16` | Database `clinics`, user and password `postgres` | `localhost:5432` |
| `clinics-rd` | `redis:7` | Token revocation and appointment slot locks | `localhost:6437` |
| `clinics-rustfs` | `rustfs/rustfs:1.0.5` | Private S3-compatible file store | API `http://localhost:9000`, console `http://localhost:9001` |

Check RustFS before starting the API. The API creates the private `clinics` bucket on boot and **exits if RustFS is down**.

```powershell
curl.exe -s http://localhost:9000/health
```

A successful health response is enough. The console login is `rustfsadmin` / `rustfsadmin` at `http://localhost:9001`. The bucket appears only after the API has started once.

### 2.4 Schema and seed

Migrations never run at boot. Apply them yourself, then seed.

```powershell
npm run db:migrate
npm run db:seed
```

Seed is idempotent. A second run prints `exists` instead of `created`.

Accounts it creates (passwords are the local development defaults already in `.env`):

| Role | Email | Password |
| --- | --- | --- |
| ADMIN | `admin@clinics.local` | `ChangeMe_2026!` |
| DOCTOR | `doctor@clinics.local` | `SeedTest#2026!` |
| RECEPTIONIST | `receptionist@clinics.local` | `SeedTest#2026!` |
| PATIENT | `patient@clinics.local` | `SeedTest#2026!` |

Seed also creates clinic **Seed Maadi Physio Center** (`Africa/Cairo`, `+201000000001`, `12 Nile St, Maadi`) and one Monday window for the seed doctor: 09:00–13:00, 30-minute slots.

Seed does **not** assign the receptionist to that clinic, and it does **not** create an appointment. Steps 6 and 8 below do that. Until the assignment exists, receptionist booking and receptionist file upload both fail.

### 2.5 Start the API

```powershell
npm run start:dev
```

Leave this terminal open. A ready process is listening on port 3000 and has created the `clinics` bucket.

### 2.6 A file whose size you know

The upload signature includes the exact byte length. Create a 128-byte file and use `128` as `sizeBytes`. The bytes do not have to be a real JPEG. The API checks the declared type and size, not the image contents.

```powershell
New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\clinics-tour" | Out-Null
[System.IO.File]::WriteAllBytes("$env:USERPROFILE\clinics-tour\knee.jpg", (New-Object byte[] 128))
[System.IO.File]::WriteAllBytes("$env:USERPROFILE\clinics-tour\labs.pdf", (New-Object byte[] 64))
(Get-Item "$env:USERPROFILE\clinics-tour\knee.jpg").Length
(Get-Item "$env:USERPROFILE\clinics-tour\labs.pdf").Length
```

Expect `128` and `64`.

---

## 3. Postman setup

Create an environment named `clinics-local`.

| Variable | Initial value |
| --- | --- |
| `base` | `http://localhost:3000` |
| `adminToken` | empty |
| `doctorToken` | empty |
| `receptionistToken` | empty |
| `patientToken` | empty |
| `otherPatientToken` | empty |
| `doctorId` | empty |
| `receptionistId` | empty |
| `patientId` | empty |
| `otherPatientId` | empty |
| `clinicId` | empty |
| `startsAt` | empty |
| `appointmentId` | empty |
| `recordId` | empty |
| `prescriptionId` | empty |
| `followUpId` | empty |
| `storageKey` | empty |
| `uploadUrl` | empty |
| `contentType` | empty |
| `contentLength` | empty |
| `radiologyId` | empty |
| `downloadUrl` | empty |

For every API call except the two storage transfers:

- URL starts with `{{base}}`.
- Header `Content-Type: application/json` on requests that have a body.
- Header `Authorization: Bearer <the token for that role>`.
- Optional header `x-custom-lang: ar` when you want the Arabic error text. English is the default.

Save tokens from login into the environment (Tests tab):

```javascript
const body = pm.response.json();
pm.environment.set("doctorToken", body.tokens.accessToken);
pm.environment.set("doctorId", body.user.id);
```

Change the variable names per role. Login returns `user.id`, `user.email`, `user.role`, `tokens.accessToken`, and `tokens.renewalToken`.

Error bodies look like this:

```json
{
  "statusCode": 403,
  "message": "…localized…",
  "error": "FORBIDDEN",
  "timestamp": "2026-11-14T18:00:00.000Z",
  "path": "/api/v1/…"
}
```

Validation failures use `error: "VALIDATION_ERROR"` and `message` as an array.

---

## 4. Tour

Run the sections in order. Later sections use ids saved earlier. Expected status codes are on each step.

### 4.1 Health and the error envelope

No token.

1. `GET {{base}}/health` → **200**

   ```json
   { "status": "healthy", "components": { "database": "up", "cacheLockStore": "up" } }
   ```

   `degraded` means Redis is down and Postgres is up. `unhealthy` (HTTP 503) means Postgres is down. Storage is not in this payload.

2. `GET {{base}}/api/v1/auth/me` with no Authorization header → **401**, `error: "AUTHENTICATION_ERROR"`.

3. `POST {{base}}/api/v1/demo/validate` with body `{ "email": "not-an-email", "age": -1 }` → **400**. Repeat with header `x-custom-lang: ar` and confirm the messages change language.

4. `POST {{base}}/api/v1/demo/validate` with `{ "email": "sara@example.com", "age": 30 }` → **200** `{ "received": { "email": "sara@example.com", "age": 30 } }`.

5. `GET {{base}}/api/v1/demo/fault` → **500**. The body must not contain the string `SECRET_INTERNAL_DETAIL_DO_NOT_LEAK`.

### 4.2 Sign in every seed account

`POST {{base}}/api/v1/auth/login`

```json
{ "email": "admin@clinics.local", "password": "ChangeMe_2026!" }
```

Repeat for the doctor, receptionist, and patient, using `SeedTest#2026!`. Each call is **200**. Save each `accessToken` and each `user.id`.

Wrong password, unknown email, and a suspended account all return the same **401** `auth.invalid_credentials`. Try a wrong password once and confirm the message does not say whether the email exists.

Then, with the admin token:

6. `GET {{base}}/api/v1/auth/me` → **200** with `id`, `email`, `role: "ADMIN"`, `sessionId`.

7. `POST {{base}}/api/v1/auth/renew` (no Bearer header) with `{ "renewalToken": "<renewalToken from login>" }` → **200** and a new pair. The old renewal token is dead. Send it again → **401** `auth.renewal_invalid`.

8. `POST {{base}}/api/v1/auth/signout` with `Authorization: Bearer {{adminToken}}` → **200** `{ "signedOut": true }`. Call `GET /auth/me` with that same token → **401**. Log the admin in again and save the new token. The tour needs a live admin token from here on.

### 4.3 Register a second patient

You need a second patient to prove one patient cannot read another's chart.

`POST {{base}}/api/v1/auth/register` (no token)

```json
{
  "email": "sara.tour@example.com",
  "password": "TourPass#2026",
  "fullName": "Sara Tour",
  "phone": "+201111111111"
}
```

**201**. Save `tokens.accessToken` as `otherPatientToken` and `user.id` as `otherPatientId`.

Registering the same email again → **409**. A password shorter than 8 characters, or a missing phone → **400**.

### 4.4 Role probe

`GET {{base}}/api/v1/demo/admin-only`

| Token | Result |
| --- | --- |
| Admin | **200** `{ "ok": true, "role": "ADMIN" }` |
| Doctor, receptionist, or patient | **403** |

### 4.5 Clinics and the receptionist assignment

1. `GET {{base}}/api/v1/clinics?page=1&pageSize=20` with the patient token → **200**. Copy the id of **Seed Maadi Physio Center** into `clinicId`. `includeInactive=true` also lists inactive clinics. Default listing hides them.

2. `GET {{base}}/api/v1/clinics/{{clinicId}}` → **200**. A random UUID → **404**.

3. `POST {{base}}/api/v1/clinics` as admin:

   ```json
   {
     "name": "Tour Zamalek Clinic",
     "addressLine": "1 26th of July, Zamalek",
     "phone": "+201000000099",
     "timezone": "Africa/Cairo"
   }
   ```

   **201**, `isActive: true`. The same name again → **409**. `"timezone": "Not/AZone"` → **400**. The same call as the doctor → **403**.

4. `PATCH {{base}}/api/v1/clinics/{{clinicId}}` as admin with `{ "phone": "+201000000001" }` → **200**. Leave the seed clinic active. Deactivating it (`"isActive": false`) stops new slot offers and leaves existing appointments in place. Do that only on the Zamalek clinic if you want to see it.

5. Assign the receptionist. This step is required before they can book or upload a file.

   `PUT {{base}}/api/v1/receptionists/{{receptionistId}}/clinics` as admin:

   ```json
   { "clinicIds": ["{{clinicId}}"] }
   ```

   **200** echoes `userId` and `clinicIds`. An empty `clinicIds` array clears every assignment.

6. `GET {{base}}/api/v1/receptionists/{{receptionistId}}/clinics` as admin, and again as the receptionist → **200**. A patient calling it → **403**.

### 4.6 Schedule, time off, and slots

The Monday window already exists. Read it, then discover a free slot. Creating a second overlapping Monday window is the conflict check.

1. `GET {{base}}/api/v1/doctors/{{doctorId}}/schedule` with any logged-in token → **200**. `windows` contains Monday `startMinute: 540`, `endMinute: 780`, `slotMinutes: 30`. `540` and `780` are minutes from midnight in the clinic timezone (09:00 and 13:00).

2. `POST {{base}}/api/v1/doctors/me/schedule` as the **doctor**:

   ```json
   {
     "clinicId": "{{clinicId}}",
     "weekday": "MONDAY",
     "startMinute": 540,
     "endMinute": 780,
     "slotMinutes": 30
   }
   ```

   **409** `scheduling.window_overlap`, because seed already created that window.

3. Optional extra window, still as the doctor, on Tuesday afternoon:

   ```json
   {
     "clinicId": "{{clinicId}}",
     "weekday": "TUESDAY",
     "startMinute": 840,
     "endMinute": 1020,
     "slotMinutes": 30
   }
   ```

   **201** includes a derived `slotCount`. `DELETE {{base}}/api/v1/doctors/me/schedule/{{windowId}}` → **204** if you want it gone. Admin can do the same under `/doctors/{{doctorId}}/schedule`. A doctor calling another doctor's `/me` path cannot; `me` is always the caller.

4. `GET {{base}}/api/v1/doctors/{{doctorId}}/available-slots?date=2026-11-16&clinicId={{clinicId}}` with the patient token → **200**.

   Copy the first slot's `startsAt` into `startsAt`. Expect eight slots, `localStart` from `09:00` through `12:30`, `timezone: "Africa/Cairo"`. A Sunday date returns **200** with `"slots": []`, not an error. A date in the past → **400**. A date more than 90 days out → **400**.

5. Optional time off, as the doctor:

   ```json
   {
     "startsAt": "2026-11-23T00:00:00.000Z",
     "endsAt": "2026-11-24T00:00:00.000Z",
     "reason": "Conference"
   }
   ```

   `POST {{base}}/api/v1/doctors/me/time-off` → **201** when no appointment sits inside that range. If one does, **409** and `details.blockingAppointments` lists them. Delete with `DELETE {{base}}/api/v1/doctors/me/time-off/{{timeOffId}}` → **204**. After a block is saved, the slots call for that date returns an empty `slots` array.

### 4.7 Book and walk an appointment

Use the `startsAt` you copied. Book as the patient so the visit belongs to `patient@clinics.local`.

1. `POST {{base}}/api/v1/appointments` as the **patient**:

   ```json
   {
     "doctorId": "{{doctorId}}",
     "clinicId": "{{clinicId}}",
     "startsAt": "{{startsAt}}"
   }
   ```

   **201**, `status: "SCHEDULED"`. Save `id` as `appointmentId`. A patient must omit `patientId` or set it to their own id. Sending `otherPatientId` → **403**.

2. Book the same slot again (second request, or the receptionist booking the other patient into it) → **409** `appointments.slot_already_booked`.

3. `GET {{base}}/api/v1/appointments/{{appointmentId}}` as the patient, the doctor, the receptionist, and the admin → **200**. As the other patient → **404** (the API hides the row rather than saying "forbidden").

4. `GET {{base}}/api/v1/appointments` as the patient → **200**, only their rows. As the receptionist or admin you must pass a range:

   `GET {{base}}/api/v1/appointments?from=2026-11-01&to=2026-11-30`

   Missing `from`/`to` for those two roles → **400**. `pageSize=101` → **400**.

5. `GET {{base}}/api/v1/appointments/{{appointmentId}}/history` → **200**. One `BOOKED` event. There is no route that writes history directly.

6. Reschedule, as the patient, to the **second** slot from the slots list (a different `startsAt`):

   `PATCH {{base}}/api/v1/appointments/{{appointmentId}}/reschedule`

   ```json
   { "startsAt": "<second slot startsAt>" }
   ```

   **200**. A body that also sends `doctorId` or `clinicId` → **400** `appointments.reschedule_immutable_fields`. Update `startsAt` in your environment to the new value. The patient cancel cutoff is 120 minutes before the visit. A reschedule inside that window → **403** `appointments.cutoff_passed`. The Monday slot is days away, so this call is outside the cutoff.

7. Do **not** cancel this appointment. The clinical section needs it. If you want to see cancel, book a second slot and then:

   `PATCH {{base}}/api/v1/appointments/{{spareId}}/cancel` as the patient

   ```json
   { "reason": "Patient travelling" }
   ```

   **200**, `status: "CANCELLED"`. Reason is required. Cancelling again → **409**.

8. Start the visit. `PATCH {{base}}/api/v1/appointments/{{appointmentId}}/status` as the **doctor**:

   ```json
   { "status": "IN_PROGRESS" }
   ```

   **200**. Legal moves are `SCHEDULED → IN_PROGRESS`, `SCHEDULED → NO_SHOW` (only after `endsAt`), and `IN_PROGRESS → COMPLETED`. A receptionist calling this route → **403**. Another doctor → **403**. `COMPLETED` while still `SCHEDULED` → **409**.

### 4.8 Medical record

`POST {{base}}/api/v1/medical-records` as the **assigned doctor**:

```json
{
  "appointmentId": "{{appointmentId}}",
  "chiefComplaint": "Persistent dry cough for two weeks",
  "diagnosis": "Suspected post-viral cough",
  "clinicalNotes": "Chest clear. Review if fever develops.",
  "vitals": {
    "temperatureCelsius": 37.2,
    "systolicMmHg": 124,
    "diastolicMmHg": 78,
    "pulseBpm": 72,
    "respiratoryRatePerMin": 16,
    "oxygenSaturationPct": 98,
    "weightKg": 71.5,
    "heightCm": 176
  }
}
```

**201**. Save `id` as `recordId`. Vitals you omit come back as `null`.

Then:

| Call | Token | Expect |
| --- | --- | --- |
| Same body again | Doctor | **409** `medicalRecords.already_recorded` |
| Create while status is still `SCHEDULED` (use a second appointment) | Doctor | **409** `medicalRecords.visit_not_recordable` |
| Body with no `chiefComplaint` | Doctor | **400** |
| `"pulseBpm": 900` | Doctor | **400** |
| `"bloodGlucose": 5.4` inside `vitals` | Doctor | **400** (unknown field) |
| `GET /api/v1/medical-records/{{recordId}}` | Patient | **200**, full text |
| Same GET | Receptionist | **404** |
| Same GET | Other patient | **404** |
| `PATCH /api/v1/medical-records/{{recordId}}` with `{ "diagnosis": "Post-viral cough" }` | Doctor | **200**. A revision of the previous text is stored |
| `GET /api/v1/medical-records/{{recordId}}/revisions` | Doctor or patient | **200**, revision 1 holds the old diagnosis |
| `POST /api/v1/medical-records/{{recordId}}/addenda` with `{ "body": "Culture negative." }` | Doctor | **201**. The original text stays. The addendum is appended |
| `GET /api/v1/patients/{{patientId}}/medical-history` | Patient | **200**, full clinical fields |
| Same history URL | Admin | **200**, full fields |
| Same history URL | Receptionist | **200**, and the items contain visit date, doctor, clinic, and appointment status only. Complaint, diagnosis, notes, vitals, and prescriptions are absent from the JSON |
| Same history URL with the other patient's id | Seed patient | **404** |
| `?pageSize=101` | Patient | **400** |

`POST /api/v1/appointments/{{appointmentId}}/late-entry-grant` is admin-only and takes `{ "reason": "Paper chart arrived late." }`. On a visit that is still inside the 72-hour creation window the answer is that a grant is not required. Use it only after that deadline has passed.

### 4.9 Prescription

`POST {{base}}/api/v1/medical-records/{{recordId}}/prescriptions` as the **authoring doctor**:

```json
{
  "closingNote": "Review in two weeks if the cough persists.",
  "items": [
    {
      "medicationName": "Amoxicillin 500mg",
      "dosage": "1 capsule",
      "frequency": "Three times daily",
      "durationDays": 7,
      "instructions": "Take with food."
    },
    {
      "medicationName": "Paracetamol 500mg",
      "dosage": "2 tablets",
      "frequency": "Every 6 hours as needed",
      "durationDays": 5
    }
  ]
}
```

**201**, `status: "ISSUED"`. Save `id` as `prescriptionId`.

| Call | Expect |
| --- | --- |
| `"items": []` | **400**, and no prescription row |
| An item with `"durationDays": 0` | **400** |
| `GET /api/v1/prescriptions/{{prescriptionId}}` as the patient, the doctor, the admin, or the receptionist | **200** full items. Reception can read a prescription. They cannot read the clinical note |
| Same GET as the other patient | **404** |
| `GET /api/v1/medical-records/{{recordId}}/prescriptions` | **200** array, oldest first, including later cancelled ones |
| `PATCH /api/v1/prescriptions/{{prescriptionId}}/cancel` with `{ "reason": "Penicillin allergy reported after issue." }` as the doctor | **200**. The items remain readable and the reason is kept |

### 4.10 Follow-up

`POST {{base}}/api/v1/medical-records/{{recordId}}/follow-up` as the doctor:

```json
{
  "timeframeDays": 14,
  "reason": "Review response to antibiotics and repeat chest examination."
}
```

**201**, `status: "PENDING"`, `overdue: false`. The server computes `recommendedDate`. Save `id` as `followUpId`. A second flag on the same record → **409**. `timeframeDays: 0` → **400**. `timeframeDays` above 90 → **400**.

| Call | Token | Expect |
| --- | --- | --- |
| `GET /api/v1/follow-ups/pending` | Receptionist | **200**, only clinics they are assigned to, soonest first |
| Same | Patient | **403** |
| Same | Doctor | **200**, only follow-ups from their own visits |
| `GET /api/v1/follow-ups/{{followUpId}}` | Patient, doctor, assigned receptionist, admin | **200** |
| Same | Other patient | **404** |

To link it, book a **second** appointment for the same patient and doctor (next free slot), leave that one `SCHEDULED`, then:

`POST {{base}}/api/v1/follow-ups/{{followUpId}}/link` as the receptionist

```json
{ "appointmentId": "<the new appointment id>" }
```

**200**, `status: "SCHEDULED"`. It leaves the pending queue. Linking again → **409**. A patient may link their own follow-up to an appointment with the **same** doctor. A patient linking a different doctor → **403**. A receptionist may link a different doctor only when the body includes `substitutedDoctorReason`.

Dismiss is the alternative to linking, and only while status is `PENDING`:

`PATCH {{base}}/api/v1/follow-ups/{{followUpId}}/dismiss` as the recommending doctor

```json
{ "reason": "Patient recovered; review no longer indicated." }
```

**200**, `status: "CANCELLED"`. The receptionist calling dismiss → **403**.

If you cancel the linked appointment later (`PATCH .../cancel`), the follow-up returns to the pending queue as `PENDING`.

---

## 5. File storage, end to end

This is three different hosts. Mixing them up is the usual failure.

| Step | Who you call | Host |
| --- | --- | --- |
| Ask for permission | Clinics API | `localhost:3000` |
| Upload the bytes | RustFS, using the URL the API just signed | `localhost:9000` |
| Confirm, then attach | Clinics API | `localhost:3000` |
| Download | RustFS, using the URL on the radiology list | `localhost:9000` |

The API never accepts the file body. Patients cannot ask for an upload URL. Doctors and admins can upload for any patient. A receptionist can upload only for a patient who has a non-cancelled appointment at a clinic that receptionist is assigned to. You already created that appointment and that assignment.

Allowed types: `image/jpeg`, `image/png`, `application/pdf`. Maximum size: 52,428,800 bytes. Permission lifetime: 15 minutes.

### 5.1 Radiology upload permission

`POST {{base}}/api/v1/storage/upload-permissions` as the **doctor**.

```json
{
  "patientId": "{{patientId}}",
  "category": "RADIOLOGY",
  "mimeType": "image/jpeg",
  "sizeBytes": 128,
  "displayName": "scans/right-knee.jpg"
}
```

**201**. Save:

- `storageKey` → `storageKey` (shape `radiology/<patientId>/<fileId>.jpg`)
- `uploadUrl` → `uploadUrl` (absolute `http://localhost:9000/...`)
- `headers["Content-Type"]` → `contentType` (`image/jpeg`)
- `headers["Content-Length"]` → `contentLength` (`128`)

Also note `displayName` came back as `right-knee.jpg`. The folder prefix was stripped and was not stored. `method` is `PUT`. `expiresAt` is about 15 minutes ahead.

Tests tab:

```javascript
const body = pm.response.json();
pm.environment.set("storageKey", body.storageKey);
pm.environment.set("uploadUrl", body.uploadUrl);
pm.environment.set("contentType", body.headers["Content-Type"]);
pm.environment.set("contentLength", body.headers["Content-Length"]);
```

Permission failures worth one call each:

| Body or token | Expect |
| --- | --- |
| Patient token | **403** |
| `"mimeType": "image/gif"` | **400** |
| `"sizeBytes": 0` or `52428801` | **400** |
| `"displayName": "///"` | **400** (empty after cleaning) |
| `"patientId"` of the doctor, or a random UUID | **404** `storage.object_not_found` |
| Receptionist, before any appointment exists for that patient | **404** |
| Two calls with the same display name | **201** twice, two different keys |

### 5.2 PUT the bytes to RustFS

New Postman request. This one does **not** use `{{base}}` and does **not** send `Authorization`.

- Method: `PUT`
- URL: `{{uploadUrl}}` pasted as the whole URL
- Body: **binary**, file `C:\Users\NV\clinics-tour\knee.jpg` (or whatever `USERPROFILE` is)
- Headers you set yourself:
  - `Content-Type: {{contentType}}` which must be exactly `image/jpeg`, with no `; charset=utf-8`
- Let Postman set `Content-Length` from the file. It must be `128`, the same number you signed. If you also type a Content-Length header, Postman can send the wrong one and RustFS rejects the signature.

Send. Expect **200**. An `ETag` header is normal.

If this call fails:

- 403 from RustFS usually means `Content-Type` or `Content-Length` differed from the signed headers, or the URL was edited.
- A request to `localhost:3000` with the file attached will never work. There is no upload route on the API.

### 5.3 Confirm

`POST {{base}}/api/v1/storage/files/confirm` as the **same doctor**:

```json
{ "storageKey": "{{storageKey}}" }
```

**200**:

```json
{
  "storageKey": "radiology/…/.jpg",
  "category": "RADIOLOGY",
  "patientId": "…",
  "mimeType": "image/jpeg",
  "sizeBytes": 128
}
```

Confirm does not create a radiology record. It only checks that the object exists and that the stored type matches the key.

| Situation | Expect |
| --- | --- |
| Confirm before the PUT | **404** `storage.object_not_found` |
| Malformed key | **400** `storage.invalid_key` |
| Patient token | **403** |
| Receptionist confirming a patient they have no appointment with | **404**, and RustFS is not contacted |
| Object stored under a different content type than the key | **409** `storage.upload_mismatch` |

To see the mismatch path: ask for a new permission, PUT the file with a **different** `Content-Type` than the one returned (RustFS should reject that PUT). If a PUT ever lands with the wrong type, confirm returns 409. A clean PUT with the signed headers then confirms with 200.

You can see the object in the RustFS console at `http://localhost:9001` (`rustfsadmin` / `rustfsadmin`), bucket `clinics`, key prefix `radiology/`.

### 5.4 Attach it as a radiology record

`POST {{base}}/api/v1/radiology-records` as the **doctor** (admin may also attach; patient and receptionist may not):

```json
{
  "patientId": "{{patientId}}",
  "storageKey": "{{storageKey}}",
  "scanType": "XRAY",
  "bodyPart": "Right knee",
  "displayName": "scans/right-knee.jpg",
  "mimeType": "image/jpeg",
  "sizeBytes": 128,
  "impression": "No fracture seen."
}
```

**201**, `status: "AVAILABLE"`. Save `id` as `radiologyId`. The body has no `download` field. `recordedAt` is when the row was created. Blank `impression` is stored as null. `scanType` is one of `XRAY`, `MRI`, `CT_SCAN`, `ULTRASOUND`.

| Situation | Expect |
| --- | --- |
| Same key a second time | **409** `radiology.already_attached` |
| `sizeBytes` or `mimeType` different from the object | **409** `storage.upload_mismatch`, no row |
| A `lab_test/...` key, or a key whose patient id is not this patient | **409** `radiology.wrong_file` |
| A key that was never uploaded | **404** `storage.object_not_found` |
| Patient or receptionist | **403** |
| Missing `bodyPart` | **400** |

### 5.5 Impression and archive

`PATCH {{base}}/api/v1/radiology-records/{{radiologyId}}/impression` as the authoring doctor:

```json
{ "impression": "Addendum: comparison with the prior film is unchanged." }
```

**200**. The previous impression, including a null one, is kept in history. There is no route to list that history. Sending `"impression": ""` clears it. A treating doctor who did not author the row → **403**. A doctor with no relationship to the patient → **404**.

`PATCH {{base}}/api/v1/radiology-records/{{radiologyId}}/status`

```json
{ "status": "ARCHIVED" }
```

**200**. The file stays in RustFS. Sending `AVAILABLE` restores it. Sending the status it already has → **200** and writes nothing else. `DELETE /api/v1/radiology-records/{{radiologyId}}` → **404**. There is no delete.

### 5.6 List and download

`GET {{base}}/api/v1/patients/{{patientId}}/radiology-records` as the **seed patient**.

**200**. `items` is newest first. The row includes:

```json
"download": {
  "url": "http://localhost:9000/clinics/radiology/…",
  "expiresAt": "…"
}
```

Save `download.url` as `downloadUrl`. Archived rows are in this list and still have a link. Default page size is 20. `pageSize=101` → **400**. A patient with zero rows who is allowed to list gets **200** `{ "items": [], "total": 0 }`.

| Caller | Expect |
| --- | --- |
| Seed patient, own id | **200**, every row |
| Admin | **200**, every row |
| The doctor who has this appointment (treating) | **200**, every row, including rows another doctor authored |
| Receptionist | **403** |
| Other patient, using the seed patient's id | **404** |
| A doctor who never treated this patient and authored nothing | **404** |

Download is another direct RustFS call:

- `GET {{downloadUrl}}`
- No Authorization header
- No JSON body

**200**, 128 bytes, and a `Content-Disposition` header that carries `right-knee.jpg`. Call the list endpoint again. The new `download.url` is different, and the previous URL keeps working until its own `expiresAt` (15 minutes). The database row does not store either URL.

### 5.7 Lab-test file (upload and confirm only)

`POST {{base}}/api/v1/storage/upload-permissions` as the **receptionist**:

```json
{
  "patientId": "{{patientId}}",
  "category": "LAB_TEST",
  "mimeType": "application/pdf",
  "sizeBytes": 64,
  "displayName": "cbc.pdf"
}
```

**201**. `storageKey` starts with `lab_test/`. PUT `labs.pdf` to that `uploadUrl` with `Content-Type: application/pdf` and a 64-byte body. Then `POST /api/v1/storage/files/confirm` → **200**, `category: "LAB_TEST"`.

Attaching that key with `POST /radiology-records` → **409** `radiology.wrong_file`. Nothing in the API lists or downloads a lab-test object. Open the RustFS console if you want to see the key under `lab_test/`.

### 5.8 What a stopped RustFS looks like

Stop only the file store, leave Postgres and Redis up:

```powershell
docker stop clinics-rustfs
```

`GET {{base}}/health` can still be healthy. `POST /api/v1/storage/upload-permissions` and the radiology list both return **503** `storage.unavailable`. Start it again with `docker start clinics-rustfs` before the next call. The API process may already have failed its bucket check only at boot; a later outage is reported per request.

---

## 6. Diagnostic diagrams

No file is involved. `POST {{base}}/api/v1/diagnostic-diagrams` as the **doctor**. Charts are immutable: `PATCH` and `DELETE` on a diagram id return **404** and change nothing.

Line chart. Send the later point first. The response must list the earlier point first.

```json
{
  "patientId": "{{patientId}}",
  "testName": "Fasting glucose",
  "category": "LINE_CHART",
  "unit": "mmol/L",
  "recordedAt": "2026-11-14T08:00:00.000Z",
  "referenceBand": { "lower": 3.9, "upper": 5.6 },
  "points": [
    { "measuredAt": "2026-11-14T08:00:00.000Z", "value": 6.1 },
    { "measuredAt": "2026-11-01T08:00:00.000Z", "value": 5.4 }
  ]
}
```

**201**. `points[0].measuredAt` is `2026-11-01`. A `recordedAt` in the future, a point after `recordedAt`, a duplicate `measuredAt`, an empty `points` array, or a datetime with no `Z` or numeric offset → **400**, and no row is stored.

Bar chart:

```json
{
  "patientId": "{{patientId}}",
  "testName": "Lipid panel",
  "category": "BAR_CHART",
  "unit": "mg/dL",
  "recordedAt": "2026-11-14T08:00:00.000Z",
  "items": [
    { "label": "LDL", "value": 128, "referenceBand": { "lower": 0, "upper": 100 } },
    { "label": "HDL", "value": 52 }
  ]
}
```

**201**. Items stay in the order you sent. A root `referenceBand` on a bar or radar chart → **400**.

Radar chart: the same shape as the bar chart with `"category": "RADAR_CHART"` and at least three items. Two items → **400**.

`GET {{base}}/api/v1/patients/{{patientId}}/diagnostic-diagrams` as the patient → **200**, newest `recordedAt` first, all three kinds.

`GET {{base}}/api/v1/patients/{{patientId}}/diagnostic-diagrams?category=LINE_CHART` → only line charts.

The read rules match radiology: patient, admin, and a treating doctor see all; a doctor who only authored charts sees those charts; a doctor with neither link gets **404**; a receptionist gets **403**; another patient gets **404**. Patient and receptionist creating a chart → **403**.

---

## 7. Suggested order on one afternoon

1. Containers healthy, migrate, seed, `start:dev`, `GET /health`.
2. Login four seed users. Register Sara. Save every id.
3. Read the seed clinic. Assign the receptionist.
4. Read Monday slots for `2026-11-16`. Book the first slot as the patient. Move it to `IN_PROGRESS` as the doctor.
5. Medical record, amend, addendum, history as patient and as receptionist.
6. Prescription, then follow-up. Book a second slot and link it.
7. Create the 128-byte and 64-byte files.
8. Doctor: permission → PUT to `uploadUrl` → confirm → attach → patient list → GET `download.url`.
9. Receptionist: lab-test permission → PUT → confirm. Attach that key and expect 409.
10. One line chart, one bar chart, one radar chart. List with and without `category`.
11. Spot-check 401 after sign-out, 403 on `/demo/admin-only` as the patient, and 404 when Sara reads the seed patient's radiology list.

---

## 8. Stop

In the API terminal, Ctrl+C. Then:

```powershell
docker compose stop
```

`docker compose down` stops and removes the containers. The RustFS volume `rustfs-data` keeps uploaded objects. `docker compose down -v` deletes that volume and the files in it. Postgres data for this compose file is not on a named volume, so removing the Postgres container drops the database. After that, run `npm run db:migrate` and `npm run db:seed` again.


---

## Multi-Tenant Onboarding, Auth Lifecycle & Practice Catalog Walkthrough (`011`)

1. **Sign in as `SUPER_ADMIN`** (omit `tenantSlug` and `X-Tenant-Slug`):
   - `POST /api/v1/auth/login` with `{ "email": "superadmin@flexa.local", "password": "<SEED_ADMIN_PASSWORD>" }`.
2. **Provision a Practice Tenant**:
   - `POST /api/v1/platform/tenants` with `{ slug, name, admin: { email, password, firstName, lastName, phone } }`.
3. **Sign in as Tenant `ADMIN`** (supply `tenantSlug` in body or `X-Tenant-Slug` header):
   - `POST /api/v1/auth/login` with `{ "tenantSlug": "flexa-demo", "email": "...", "password": "..." }`.
4. **Profile, Password Lifecycle & Staff Provisioning**:
   - `GET /api/v1/auth/me` & `PATCH /api/v1/auth/me`
   - `PATCH /api/v1/auth/password` (revokes and deletes all active sessions)
   - `POST /api/v1/users`, `GET /api/v1/users`, `PATCH /api/v1/users/:userId/status`
   - `POST /api/v1/users/:userId/password-reset-token` → `POST /api/v1/auth/reset-password`
5. **Practice Catalog & Doctors Directory**:
   - `GET/POST/PATCH/DELETE /api/v1/therapy-categories`
   - `GET/POST/PATCH/DELETE /api/v1/treatment-packages`
   - `GET/POST/GET:id/PATCH:id/DELETE:id /api/v1/doctors`
