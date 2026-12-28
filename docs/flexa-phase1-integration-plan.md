# Flexa Frontend Integration Plan (Multi-Tenant Clinical API)

**Date:** 2026-12-27  
**Status:** Planning only. Do not implement until this plan is accepted.  
**Scope:** Phased backend plan for `clinics-api` covering multi-tenancy and every missing clinical endpoint needed to integrate the active screens of `flexa-main` (Flutter desktop/web app), replacing its local SQLite and in-memory stores.

---

## 1. Goals & Locked Architectural Decisions

### Goals
1. Convert `clinics-api` into a **strictly isolated multi-tenant SaaS backend** (`Tenant` -> `Clinic`s, users, schedules, clinical records, files, caches, and locks).
2. Unblock Flutter Web & Desktop connectivity (CORS, enriched auth profile, password management, staff provisioning, and clinic-desk booking permissions).
3. Deliver complete CRUD, directory, search, and physiotherapy domain endpoints for all active `flexa-main` clinical screens while preserving existing invariants (strict TypeScript, Prisma migrations only, `en`/`ar` i18n parity, Redis locks, fail-closed auth revocation, clinical-access audit trail, and Testcontainers TDD).

### Locked Architectural Decisions

| # | Decision | Implication |
| --- | --- | --- |
| **1** | **Clinical Scope First (ERP Deferred)** | Build only what backs active `flexa-main` screens. Accounting, Billing/Invoices, ZATCA, POS, Inventory, and static Intake/SOAP mockups are deferred. |
| **2** | **Patient Is ALWAYS a `User`** | `PatientProfile` remains 1:1 with `User` (`userId` PK/FK, `role = PATIENT`). Staff-created patients (`POST /api/v1/patients`) provision `User` + `PatientProfile` transactionally (requiring `email`, optional password or generated temp password with `mustChangePassword = true`). |
| **3** | **Keep Strict Scheduling** | Preserve `DoctorWorkingWindow`, `DoctorTimeOff`, on-read slot generation, Redis distributed locks, and PostgreSQL partial unique indexes. Appointments MUST align to bookable doctor slots; clinic rooms add an occupancy constraint without weakening slot strictness. |
| **4** | **Separate Prescriptions** | Keep the existing clinical drug `Prescription` module (`MedicalRecord`-bound, immutable/cancellable) untouched. Introduce a dedicated `RehabPrescription` module for physiotherapy plans (`medications`, `advices`, `machines`, `exercises`, `otherNotes`). |
| **5** | **Multi-Tenant Architecture** | Introduce a top-level `Tenant` entity + `SUPER_ADMIN` role. Every tenant-owned table carries `tenantId`; JWT claims carry `tid`; every DB query, unique constraint, Redis key/lock, and RustFS storage prefix is isolated by `tenantId`. |
| **6** | **Allow DICOM Uploads (`application/dicom`)** | Support `.dcm` (`application/dicom`) in `StorageModule` for `PATIENT_DOCUMENT` and `RADIOLOGY` categories (keeping `BODY_MAP_IMAGE` restricted to `image/jpeg` and `image/png`), verified via a **132-byte** ranged `GetObject` checking ASCII `DICM` (`0x44 0x49 0x43 0x4d`) at offset `128..131`. |
| **7** | **Doctor Tenant Patient Directory Access** | `GET /api/v1/patients` is available to `DOCTOR` across their tenant for non-clinical demographic lookup, booking, and referrals, while clinical details and tabs (medical history, attachments, assessments, rehab prescriptions, radiology, diagrams) remain strictly scoped to treating/authored doctors. |

---

## 2. Phase Roadmap Index

Each phase is independently deliverable, backed by failing-first unit & Testcontainers integration tests, and leaves all quality gates green before the next phase starts.

| Phase | Title | Prisma Migration | Primary Outcome |
| --- | --- | --- | --- |
| **Phase 1** | Multi-Tenancy Foundation & CORS | `add_multi_tenancy` | Full tenant isolation across DB, JWT, Redis, and RustFS; `SUPER_ADMIN` tenant provisioning; CORS for Flutter Web |
| **Phase 2** | Auth Enrichment, Password Recovery & Staff Provisioning | `add_password_reset_tokens` | Enriched `/auth/me`, profile self-edit, password change/reset, Admin `/users` CRUD & instant session-revoking suspend |
| **Phase 3** | Practice Catalog & Doctors Directory | `extend_doctors_categories_packages` | Therapy Categories CRUD, Treatment Packages CRUD, and Doctors Directory CRUD with live workload counts |
| **Phase 4** | Patients Directory, Package Enrollments & Attachments (incl. DICOM) | `extend_patients_enrollments_attachments` | Full Patients CRUD (always `User`), surgeries, package enrollments, RustFS `PATIENT_DOCUMENT`/`BODY_MAP_IMAGE` + DICOM 132-byte verification |
| **Phase 5** | Clinic Rooms & Strict Scheduling Extensions | `clinic_rooms_and_appointment_extensions` | `ClinicRoom` CRUD, dual doctor+room locks, `WAITING` check-in status, `ADMIN`/`DOCTOR` booking, hydrated `AppointmentView`, package session counting |
| **Phase 6** | Separate Rehab Prescriptions & Outcome Assessments / Body Map | `rehab_prescriptions_and_outcome_assessments` | Patient-level `RehabPrescriptionsModule` CRUD and `OutcomeAssessmentsModule` CRUD (BodyMap markers + RustFS custom views + progression stats) |
| **Phase 7** | Clinic Overview Dashboard, Global Search & Notifications | `add_app_notifications` | `GET /dashboards/overview`, `GET /search`, and `NotificationsModule` wired into `FollowUpReminderScheduler` |
| **Deferred** | Clinic ERP (Out of Scope) | — | Accounting, Billing/Invoices, ZATCA Phase 2, POS, Inventory/Suppliers/POs/Equipment, Static Intake/SOAP |

---

## Phase 1 — Multi-Tenancy Foundation & CORS

**Goal:** Isolate all existing data, auth sessions, Redis caches/locks, and RustFS storage by `Tenant`, enable CORS for Flutter Web, and expose `SUPER_ADMIN` tenant management.

### 1.1 Schema & Migration (`YYYYMMDD_add_multi_tenancy`)
- **New Enum:** `TenantStatus { ACTIVE, SUSPENDED }`.
- **Modified Enum:** `Role` adds `SUPER_ADMIN`.
- **New Model:** `Tenant` (`id`, `slug @unique`, `name`, `status`, `createdAt`, `updatedAt`).
- **Modified Existing Models:**
  - Add `tenantId` (`@db.Uuid`) + FK to `Tenant` + indexes on: `User` (nullable **only** for `SUPER_ADMIN`), `Clinic`, `DoctorWorkingWindow`, `DoctorTimeOff`, `ReceptionistClinicAssignment`, `Appointment`, `AppointmentEvent`, `MedicalRecord`, `Prescription`, `FollowUp`, `ClinicalAccessAudit`, `RadiologyRecord`, `DiagnosticDiagram`.
  - Add PostgreSQL `CHECK` constraint on `User`: `(role = 'SUPER_ADMIN' AND "tenantId" IS NULL) OR (role <> 'SUPER_ADMIN' AND "tenantId" IS NOT NULL)`.
  - Convert unique constraints to tenant-scoped:
    - `User`: `@@unique([tenantId, email])` + partial unique index on `email WHERE "tenantId" IS NULL` for `SUPER_ADMIN`.
    - `Clinic`: `@@unique([tenantId, name])`.
  - Migration backfills any existing rows to a deterministic default tenant (`slug = 'default'`, `name = 'Default Practice'`) before enforcing `NOT NULL`.

### 1.2 Design Rules
- **CORS (`src/config/env.schema.ts`, `src/main.ts`):** Add `CORS_ORIGINS` (comma-separated origins) and enable `app.enableCors({ origin, credentials: true, allowedHeaders: ['Authorization', 'Content-Type', 'Accept-Language', 'x-custom-lang', 'X-Tenant-Slug', 'X-Request-Id'], exposedHeaders: ['X-Request-Id'] })`.
- **Tenant Resolution on Public Auth:** `POST /auth/login` and `POST /auth/register` resolve tenant via `tenantSlug` in body (or `X-Tenant-Slug` header, body takes precedence). Unknown/suspended tenants return generic `auth.invalid_credentials` / `tenant.not_found`.
- **JWT & Guard:** Add `tid: string | null` to `AccessClaims` and `tenantId: string | null` to `AuthContext`. `JwtAuthGuard` verifies `user.tenantId === claims.tid` and (for non-`SUPER_ADMIN`) `user.tenant.status === 'ACTIVE'`. Tenant routes reject `tenantId === null`; attach `tenantId` to `request-context.ts`, JSON logs, and OTEL spans.
- **Cross-Store Isolation:**
  - **PostgreSQL:** Every query filters by `tenantId: auth.tenantId`. Cross-tenant IDs return **`404`** (never `403`).
  - **Redis:** Prefix all locks and caches with `tenantId`:
    - `appointment:{tenantId}:doctor:{doctorId}:slot:{iso}`
    - `dash:admin:{tenantId}:{startDate}:{endDate}:{clinicId ?? 'all'}`
    - `dash:doctor:{tenantId}:{doctorId}:...`
  - **RustFS:** Prefix keys as `{tenantId}/{category}/{patientId}/{fileId}.{ext}` (`storage-key.ts`); assert `parsed.tenantId === auth.tenantId` on confirm, attach, and download.
  - **Background Jobs:** `FollowUpReminderScheduler` and `ClinicalAuditRetentionScheduler` process across active tenants while preserving `tenantId` on every emitted record.

### 1.3 Endpoints (`/api/v1`)
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/platform/tenants` | `SUPER_ADMIN` | Create tenant + bootstrap tenant `ADMIN` transactionally |
| `GET` | `/platform/tenants` | `SUPER_ADMIN` | Paginated tenant list |
| `GET` | `/platform/tenants/:tenantId` | `SUPER_ADMIN` | Read tenant details |
| `PATCH` | `/platform/tenants/:tenantId` | `SUPER_ADMIN` | Update tenant name / status (`ACTIVE` / `SUSPENDED`) |
| `POST` | `/auth/register` *(mod)* | `@Public()` | Adds `tenantSlug` |
| `POST` | `/auth/login` *(mod)* | `@Public()` | Adds `tenantSlug`; embeds `tid` in JWT + returns tenant summary |

### 1.4 Files & Tasks
- **Create:** `src/modules/tenants/*`, `src/common/decorators/tenant-scoped.decorator.ts`, `test/integration/multi-tenancy-isolation.integration.spec.ts`.
- **Modify:** `prisma/schema.prisma`, `prisma/seed.ts`, `src/main.ts`, `src/config/*`, `src/common/guards/jwt-auth.guard.ts`, `src/common/logging/request-context.ts`, `src/common/access/treating-doctor.ts`, `src/modules/{auth,clinics,scheduling,appointments,medical-records,prescriptions,follow-ups,storage,radiology,diagnostic-diagrams,dashboards,audit}/*`, `src/i18n/{en,ar}/*`, `src/app.module.ts`.
- [ ] Add `CORS_ORIGINS` config and `app.enableCors()`.
- [ ] Create and apply `add_multi_tenancy` migration; update `prisma/seed.ts` with `SUPER_ADMIN` + default `flexa-demo` tenant.
- [ ] Update `TokenService`, `JwtAuthGuard`, `AuthService`, and request logging context for `tid` / `tenantId`.
- [ ] Build `TenantsModule` (`/platform/tenants`).
- [ ] Retrofit `tenantId` filtering across all existing modules, Redis keys, and RustFS key prefixes.
- [ ] Add `multi-tenancy-isolation.integration.spec.ts`.

### 1.5 Exit Criteria
- All existing unit/integration/e2e suites pass under multi-tenancy.
- Tenant A (`ADMIN`/`DOCTOR`/`RECEPTIONIST`/`PATIENT`) requesting any Tenant B resource returns `404`; Redis caches never collide across tenants; RustFS rejects cross-tenant storage keys; suspending a tenant immediately causes `401` on active tokens and `/auth/renew`.

---

## Phase 2 — Auth Enrichment, Password Recovery & Staff Provisioning

**Goal:** Enable Flutter Login, user header display, self-service profile & password updates, password recovery, and Admin staff onboarding/suspension over HTTP.

### 2.1 Schema & Migration (`YYYYMMDD_add_password_reset_tokens`)
- **Modified Model (`User`):** add `mustChangePassword Boolean @default(false)`.
- **New Model:** `PasswordResetToken` (`id`, `userId`, `tokenDigest @unique`, `expiresAt`, `consumedAt?`, `createdAt`).

### 2.2 Design Rules
- `GET /auth/me` returns `{ id, tenantId, tenant: { id, slug, name }, email, role, status, mustChangePassword, sessionId, profile: { firstName, lastName, fullName, phone, specialty }, assignedClinicIds }`.
- `PATCH /auth/password` verifies `currentPassword`, updates `passwordHash`, clears `mustChangePassword`, advances `sessionsInvalidBefore`, and revokes other sessions.
- `POST /auth/forgot-password` (credential rate-limit bucket) stores SHA-256 `tokenDigest` (30-min TTL) and always returns `200 { accepted: true }` to prevent account enumeration.
- `POST /auth/reset-password` (credential rate-limit bucket) consumes token, updates password, and revokes all user sessions.
- `PATCH /users/:userId/status` prevents self-suspension and immediately revokes all active sessions via `SessionRegistryService.revokeAllSessionsForUser`.

### 2.3 Endpoints (`/api/v1`)
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/auth/me` *(mod)* | Authenticated | Enriched session + tenant + profile + `assignedClinicIds` |
| `PATCH` | `/auth/me` | Authenticated | Update own non-privileged profile fields |
| `PATCH` | `/auth/password` | Authenticated | Change password & clear `mustChangePassword` |
| `POST` | `/auth/forgot-password` | `@Public()` | Issue password reset token (`{ tenantSlug, email }`) |
| `POST` | `/auth/reset-password` | `@Public()` | Consume reset token & revoke all sessions |
| `POST` | `/users` | `ADMIN` | Provision `ADMIN`, `DOCTOR`, or `RECEPTIONIST` in tenant |
| `GET` | `/users` | `ADMIN` | Paginated tenant user directory (`role`, `status`, `search`) |
| `PATCH` | `/users/:userId/status` | `ADMIN` | Suspend or reactivate account |

### 2.4 Files & Tasks
- **Create:** `src/modules/users/users.controller.ts` + DTOs, `test/integration/users-auth-lifecycle.integration.spec.ts`.
- **Modify:** `prisma/schema.prisma`, `src/modules/auth/*`, `src/modules/users/*`, `src/common/rate-limit/rate-limit.classify.ts`, `src/i18n/{en,ar}/*`.
- [ ] Create migration `add_password_reset_tokens` + `User.mustChangePassword`.
- [ ] Enrich `GET /auth/me` and add `PATCH /auth/me`.
- [ ] Implement `PATCH /auth/password`, `POST /auth/forgot-password`, and `POST /auth/reset-password` (wired into credential rate-limit bucket).
- [ ] Implement `UsersController` (`POST /users`, `GET /users`, `PATCH /users/:userId/status`).

### 2.5 Exit Criteria
- Admin can provision and suspend staff via HTTP; suspended users fail existing tokens and renewal immediately; password change/reset rotates credentials and invalidates prior sessions; Flutter Login + user header run end-to-end.

---

## Phase 3 — Practice Catalog & Doctors Directory

**Goal:** Back `flexa-main`'s Dashboard therapy categories, treatment packages catalog, and Crew/Doctors directory with tenant-scoped CRUD APIs.

### 3.1 Schema & Migration (`YYYYMMDD_extend_doctors_categories_packages`)
- **New Enum:** `DoctorStatus { ACTIVE, ON_LEAVE }`.
- **Modified Model (`DoctorProfile`):** add `firstName`, `lastName` (keeping `fullName` synced), `phone?`, `bio?`, `status DoctorStatus @default(ACTIVE)`.
- **New Model:** `TherapyCategory` (`id`, `tenantId`, `name`, `description`, `iconName`, `isActive @default(true)`, `createdAt`, `updatedAt`, `@@unique([tenantId, name])`).
- **New Model:** `TreatmentPackage` (`id`, `tenantId`, `title`, `sessions`, `cost Decimal(10,2)`, `iconName`, `colorHex`, `features String[]`, `isPopular @default(false)`, `isActive @default(true)`, `createdAt`, `updatedAt`, `@@unique([tenantId, title])`).

### 3.2 Design Rules
- `GET /therapy-categories` returns active categories (`?includeInactive=true` for `ADMIN`) with live `activePatientsCount` (defaults to `0` until Phase 4 links `PatientProfile.therapyCategoryId`, then computed dynamically).
- `GET /treatment-packages` returns active packages with live `activePatientsCount` (active enrollments count).
- `DELETE` on categories/packages soft-deactivates (`isActive = false`) if referenced by patients/enrollments/appointments, or deletes if unreferenced.
- `GET /doctors` supports `search` (name/specialty), `specialty`, `status`, `clinicId` (doctors with working windows in that clinic), and returns computed `assignedPatientsCount` and `sessionsThisWeekCount`.
- `DELETE /doctors/:doctorId` soft-deactivates (`User.status = SUSPENDED`, revokes sessions) and refuses with `409` if future `SCHEDULED`/`WAITING` appointments exist.

### 3.3 Endpoints (`/api/v1`)
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/therapy-categories` | Authenticated | List categories with live `activePatientsCount` |
| `POST` | `/therapy-categories` | `ADMIN` | Create therapy category |
| `PATCH` | `/therapy-categories/:categoryId` | `ADMIN` | Update category |
| `DELETE` | `/therapy-categories/:categoryId` | `ADMIN` | Delete or soft-deactivate category |
| `GET` | `/treatment-packages` | Authenticated | List packages with live `activePatientsCount` |
| `POST` | `/treatment-packages` | `ADMIN` | Create treatment package |
| `PATCH` | `/treatment-packages/:packageId` | `ADMIN` | Update treatment package |
| `DELETE` | `/treatment-packages/:packageId` | `ADMIN` | Delete or soft-deactivate package |
| `GET` | `/doctors` | Authenticated | List/search doctors + workload counts |
| `POST` | `/doctors` | `ADMIN` | Create `User(DOCTOR)` + `DoctorProfile` |
| `GET` | `/doctors/:doctorId` | Authenticated | Doctor profile + assigned patients summary |
| `PATCH` | `/doctors/:doctorId` | `ADMIN`, self `DOCTOR` (limited fields) | Update doctor profile/status |
| `DELETE` | `/doctors/:doctorId` | `ADMIN` | Soft-deactivate/suspend doctor |

### 3.4 Files & Tasks
- **Create:** `src/modules/therapy-categories/*`, `src/modules/treatment-packages/*`, `src/modules/doctors/*`, `test/integration/{categories-packages,doctors}.integration.spec.ts`.
- **Modify:** `prisma/schema.prisma`, `prisma/seed.ts` (seed default categories & 3 packages), `src/modules/users/users.service.ts`, `src/i18n/{en,ar}/*`, `src/app.module.ts`.
- [ ] Create migration `extend_doctors_categories_packages`.
- [ ] Implement `TherapyCategoriesModule` CRUD.
- [ ] Implement `TreatmentPackagesModule` CRUD.
- [ ] Implement `DoctorsModule` CRUD + workload aggregation queries.

### 3.5 Exit Criteria
- Flutter's Dashboard categories & packages grids and Crew/Doctors directory/detail/form pages can run entirely on `clinics-api`.

---

## Phase 4 — Patients Directory, Package Enrollments & Attachments (incl. DICOM)

**Goal:** Deliver full patient management (always backed by `User`), physiotherapy clinical profile fields, package enrollment tracking, and RustFS medical report attachments including DICOM verification.

### 4.1 Schema & Migration (`YYYYMMDD_extend_patients_enrollments_attachments`)
- **New Enums:**
  - `Gender { MALE, FEMALE, OTHER, UNSPECIFIED }`
  - `PatientStatus { ACTIVE, DISCHARGED, ON_HOLD }`
  - `PackageEnrollmentStatus { ACTIVE, COMPLETED, CANCELLED }`
- **Modified Model (`PatientProfile`):** add `firstName`, `lastName` (keeping `fullName` synced), `dateOfBirth? DateTime @db.Date`, `gender Gender @default(UNSPECIFIED)`, `status PatientStatus @default(ACTIVE)`, `primaryDiagnosis?`, `referringDoctorId?`, `therapyCategoryId?`, `injuryDate? DateTime @db.Date`, `contraindications String[]`, `additionalNotes?`, `insuranceProvider?`, `insurancePolicyNumber?`, `archivedAt? DateTime`.
- **New Models:**
  - `PatientSurgery` (`id`, `patientId`, `details`, `surgeryDate DateTime @db.Date`).
  - `PatientPackageEnrollment` (`id`, `tenantId`, `patientId`, `packageId`, `totalSessions`, `sessionsCompleted @default(0)`, `status PackageEnrollmentStatus @default(ACTIVE)`, `enrolledAt`, `completedAt?`).
  - `PatientAttachment` (`id`, `tenantId`, `patientId`, `authorId`, `displayName`, `mimeType`, `fileSizeBytes`, `storageKey @unique`, `status RadiologyFileStatus @default(AVAILABLE)`, `createdAt`).

### 4.2 Design Rules
- **Patient Always a `User` (Locked #2):** `POST /patients` creates `User(role=PATIENT, tenantId)` + `PatientProfile` + optional `PatientSurgery[]` + optional initial `PatientPackageEnrollment` in one Prisma transaction. If `password` is omitted, generate a strong random password and set `mustChangePassword = true`.
- **Doctor Directory Visibility vs. PHI Scope (Locked #7):**
  - `GET /patients` allows `ADMIN`, `RECEPTIONIST`, and `DOCTOR` to search/filter tenant-wide non-clinical demographic & scheduling fields (`fullName`, `phone`, `email`, `status`, `therapyCategory`, `referringDoctor`, `activePackage` progress).
  - `GET /patients/:patientId` returns `latestAssessment` summary and presigned `attachments` **only** for `ADMIN`, treating `DOCTOR`, and self `PATIENT` (omitted for `RECEPTIONIST` and non-treating `DOCTOR`).
  - `GET /patients/:patientId/attachments` is strictly scoped to `ADMIN`, treating `DOCTOR`, and self `PATIENT` (returns `404` otherwise) and decorated with `@AuditsClinicalAccess('PATIENT_DOCUMENT')`.
- **Soft-Archive Delete:** `DELETE /patients/:patientId` (`ADMIN`) suspends `User` and sets `PatientProfile.status = DISCHARGED` + `archivedAt = now()` so EHR & audit integrity is preserved.
- **Storage & DICOM Support (Locked #6):**
  - Extend `StorageCategory` to `RADIOLOGY | LAB_TEST | PATIENT_DOCUMENT | BODY_MAP_IMAGE`.
  - Add `application/dicom` -> `.dcm` in `storage-key.ts`:
    - `PATIENT_DOCUMENT` & `RADIOLOGY`: `image/jpeg`, `image/png`, `application/pdf`, `application/dicom`.
    - `LAB_TEST`: `image/jpeg`, `image/png`, `application/pdf`.
    - `BODY_MAP_IMAGE`: `image/jpeg`, `image/png`.
  - Increase ranged `GetObject` prefix read in `ObjectStorage` / `RustfsObjectStorage` from `16` bytes to **`132` bytes** (`bytes=0-131`).
  - Update `magic-bytes.ts`: validate `application/dicom` by asserting `prefix.length >= 132` and bytes `128..131 === [0x44, 0x49, 0x43, 0x4d]` (`DICM`).

### 4.3 Endpoints (`/api/v1`)
| Method | Path | Roles | Audit | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/patients` | `ADMIN`, `RECEPTIONIST`, `DOCTOR` | — | Paginated tenant directory (`search`, `therapyCategoryId`, `doctorId`, `status`) |
| `POST` | `/patients` | `ADMIN`, `RECEPTIONIST`, `DOCTOR` | — | Create `User(PATIENT)` + `PatientProfile` (+ surgeries & optional package) |
| `GET` | `/patients/:patientId` | `ADMIN`, `RECEPTIONIST`, `DOCTOR`, self `PATIENT` | `PATIENT_PROFILE` | Full profile + active package + next visit (+ clinical summary if authorized) |
| `PATCH` | `/patients/:patientId` | `ADMIN`, `RECEPTIONIST`, `DOCTOR` | — | Update demographics, diagnosis, surgeries, contraindications, insurance |
| `DELETE` | `/patients/:patientId` | `ADMIN` | — | Soft-archive/suspend patient |
| `POST` | `/patients/:patientId/packages` | `ADMIN`, `RECEPTIONIST` | — | Enroll patient in a treatment package |
| `GET` | `/patients/:patientId/packages` | `ADMIN`, `RECEPTIONIST`, treating `DOCTOR`, self `PATIENT` | — | List enrollments & session progress |
| `PATCH` | `/patients/:patientId/packages/:enrollmentId` | `ADMIN`, `RECEPTIONIST` | — | Update/cancel package enrollment |
| `POST` | `/patients/:patientId/attachments` | `ADMIN`, `DOCTOR`, `RECEPTIONIST` | — | Attach confirmed RustFS `PATIENT_DOCUMENT` |
| `GET` | `/patients/:patientId/attachments` | `ADMIN`, treating `DOCTOR`, self `PATIENT` | `PATIENT_DOCUMENT` | List medical reports with 15-min presigned GET URLs |
| `DELETE` | `/patients/:patientId/attachments/:attachmentId` | `ADMIN`, author `DOCTOR` | — | Archive attachment |
| `POST` | `/storage/upload-permissions` *(mod)* | `DOCTOR`, `ADMIN`, `RECEPTIONIST` | — | Adds `PATIENT_DOCUMENT`, `BODY_MAP_IMAGE`, and `application/dicom` |
| `POST` | `/storage/files/confirm` *(mod)* | `DOCTOR`, `ADMIN`, `RECEPTIONIST` | — | Validates tenant prefix + 132-byte magic bytes (JPEG/PNG/PDF/DICOM) |

### 4.4 Files & Tasks
- **Create:** `src/modules/patients/*`, `src/modules/treatment-packages/patient-packages.controller.ts`, `test/integration/{patients,patient-attachments-dicom}.integration.spec.ts`.
- **Modify:** `prisma/schema.prisma`, `src/modules/storage/{storage-key.ts,magic-bytes.ts,object-storage.ts,rustfs-object-storage.ts,storage.service.ts,dto/*}`, `src/modules/therapy-categories/*` (wire live `activePatientsCount`), `src/modules/treatment-packages/*` (wire live `activePatientsCount`), `src/modules/doctors/*` (wire `assignedPatientsCount` & assigned patients list), `src/modules/auth/dto/register.dto.ts` (`firstName`/`lastName`), `src/i18n/{en,ar}/*`, `src/app.module.ts`.
- [ ] Create migration `extend_patients_enrollments_attachments`.
- [ ] Extend `StorageModule` for `PATIENT_DOCUMENT`, `BODY_MAP_IMAGE`, `application/dicom` (`.dcm`), and 132-byte `DICM` magic-byte checks (+ unit tests in `magic-bytes.spec.ts`).
- [ ] Implement `PatientsModule` CRUD + surgeries + doctor directory scoping.
- [ ] Implement `PatientPackageEnrollment` endpoints.
- [ ] Implement `PatientAttachmentsService` with RustFS verification and clinical audit logging.

### 4.5 Exit Criteria
- Valid DICOM files (128-byte preamble + `DICM`) confirm & attach on `PATIENT_DOCUMENT`/`RADIOLOGY`; non-DICOM bytes declared as `application/dicom` fail with `storage.upload_mismatch`; `application/dicom` is rejected on `BODY_MAP_IMAGE`.
- `DOCTOR` can search tenant patients in `GET /patients`, while an untreated `DOCTOR` calling `GET /patients/:id/attachments` receives `404` and logs a `REFUSED` audit row.
- Flutter's Patients Directory, Create/Edit Patient Form, and Patient Overview tab run end-to-end.

---

## Phase 5 — Clinic Rooms & Strict Scheduling Extensions

**Goal:** Add clinic room management with concurrency locking, expand booking roles and check-in statuses (`WAITING`), hydrate appointment views for the calendar, and count package sessions automatically on completion — while keeping strict slot scheduling intact.

### 5.1 Schema & Migration (`YYYYMMDD_clinic_rooms_and_appointment_extensions`)
- **Modified Enum:** `AppointmentStatus` adds `WAITING`.
- **New Model:** `ClinicRoom` (`id`, `tenantId`, `clinicId`, `name`, `roomType?`, `isActive @default(true)`, `createdAt`, `updatedAt`, `@@unique([clinicId, name])`).
- **Modified Model (`Appointment`):** add optional `roomId?`, `therapyCategoryId?`, `enrollmentId?`, `notes? @db.VarChar(1000)`.
- **Partial Unique Indexes:**
  - Update active doctor-slot and patient-slot partial unique indexes to cover `status IN ('SCHEDULED', 'WAITING', 'IN_PROGRESS')`.
  - Add active room-slot partial unique index on `(roomId, startsAt)` WHERE `"roomId" IS NOT NULL AND status IN ('SCHEDULED', 'WAITING', 'IN_PROGRESS')`.

### 5.2 Design Rules
- **Strict Slot Engine Preserved (Locked #3):** Bookings and reschedules must still align to a valid `DoctorWorkingWindow` slot via `generateSlots`.
- **Dual Concurrency Locking:** When `roomId` is supplied, `BookingLockService` acquires both `appointment:{tenantId}:doctor:{doctorId}:slot:{iso}` and `appointment:{tenantId}:room:{roomId}:slot:{iso}` in deterministic sorted order to prevent deadlocks, and verifies no overlapping active appointment exists for that room inside the transaction.
- **Role & Status Machine Updates:**
  - `POST /appointments` roles expand to `['PATIENT', 'RECEPTIONIST', 'ADMIN', 'DOCTOR']` (`DOCTOR` may book into own slots; `ADMIN` may book in any active clinic of the tenant).
  - Transitions: `SCHEDULED -> WAITING | IN_PROGRESS | CANCELLED | NO_SHOW`; `WAITING -> IN_PROGRESS | CANCELLED | NO_SHOW`; `IN_PROGRESS -> COMPLETED`; terminal states unchanged.
  - `RECEPTIONIST` may transition `SCHEDULED -> WAITING` on assigned clinics (front-desk check-in).
- **Package Session Accounting:** Transitioning an appointment with `enrollmentId` to `COMPLETED` atomically increments `PatientPackageEnrollment.sessionsCompleted` inside the same transaction (auto-setting `status = COMPLETED` & `completedAt = now()` when `sessionsCompleted >= totalSessions`).
- **Hydrated `AppointmentView`:** Include `patientName`, `doctorName`, `clinicName`, `roomId`, `roomName`, `therapyCategoryId`, `therapyCategoryName`, `enrollmentId`, `notes`, `durationMinutes`, `createdAt`.
- **Metadata-Only Patch (`PATCH /appointments/:id`):** Updates `roomId`, `therapyCategoryId`, `enrollmentId`, `notes` on non-terminal appointments (taking room lock if `roomId` changes), without weakening strict `/reschedule`.

### 5.3 Endpoints (`/api/v1`)
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/clinics/:clinicId/rooms` | Authenticated | List rooms for a clinic |
| `POST` | `/clinics/:clinicId/rooms` | `ADMIN` | Create room/facility |
| `PATCH` | `/clinics/:clinicId/rooms/:roomId` | `ADMIN` | Update room |
| `DELETE` | `/clinics/:clinicId/rooms/:roomId` | `ADMIN` | Delete or soft-deactivate room |
| `GET` | `/doctors/:doctorId/available-slots` *(mod)* | Authenticated | Strict slots with optional `roomId` availability filter |
| `POST` | `/appointments` *(mod)* | `PATIENT`, `RECEPTIONIST`, `ADMIN`, `DOCTOR` | Strict slot booking + optional `roomId`, `therapyCategoryId`, `enrollmentId`, `notes` |
| `GET` | `/appointments` *(mod)* | Authenticated (scoped) | Hydrated `AppointmentView` |
| `PATCH` | `/appointments/:appointmentId` | `ADMIN`, `RECEPTIONIST`, assigned `DOCTOR` | Update metadata (`roomId`, `therapyCategoryId`, `enrollmentId`, `notes`) |
| `PATCH` | `/appointments/:appointmentId/status` *(mod)* | `DOCTOR`, `ADMIN`, `RECEPTIONIST` (`WAITING` only) | Adds `WAITING`; increments package `sessionsCompleted` on `COMPLETED` |

### 5.4 Files & Tasks
- **Create:** `src/modules/clinics/rooms.controller.ts`, `src/modules/clinics/rooms.service.ts`, `src/modules/clinics/dto/*room*.dto.ts`, `src/modules/appointments/dto/update-appointment-metadata.dto.ts`, `test/integration/rooms-and-appointments.integration.spec.ts`.
- **Modify:** `prisma/schema.prisma`, `prisma/seed.ts` (seed sample rooms), `src/modules/scheduling/*`, `src/modules/appointments/*`, `src/i18n/{en,ar}/*`.
- [ ] Create migration `clinic_rooms_and_appointment_extensions`.
- [ ] Implement `ClinicRoom` CRUD under `ClinicsModule`.
- [ ] Implement dual doctor+room Redis lock + room overlap check + optional `roomId` filter on `/available-slots`.
- [ ] Expand booking roles, add `WAITING` status, hydrate `AppointmentView`, add metadata `PATCH`, and wire transactional package session increment.

### 5.5 Exit Criteria
- Parallel bookings for the same `(roomId, startsAt)` across two doctors yield 1 success and 1 `409`; `SCHEDULED -> WAITING -> IN_PROGRESS -> COMPLETED` succeeds and increments `sessionsCompleted` once; Flutter's Schedule calendar & Book Session flow work without N+1 lookups.

---

## Phase 6 — Separate Rehab Prescriptions & Outcome Assessments / Body Map

**Goal:** Build the two physiotherapy-specific clinical modules backing the Patient Prescriptions tab, Outcome Measures progression dashboard, and Interactive Body Map editor.

### 6.1 Schema & Migration (`YYYYMMDD_rehab_prescriptions_and_outcome_assessments`)
- **New Enums:**
  - `RehabPrescriptionCategory { MEDICATION, ADVICE, MACHINE, EXERCISE }`
  - `AssessmentTool { BODY_MAP, LEFS, DASH, NDI, VAS, CUSTOM }`
  - `SymptomPattern { WORSE_IN_MORNING, CONSTANT, WORSE_AT_NIGHT }`
- **New Models:**
  - `RehabPrescription` (`id`, `tenantId`, `patientId`, `authorId`, `appointmentId?`, `prescribedAt`, `otherNotes? @db.VarChar(2000)`, `createdAt`, `updatedAt`).
  - `RehabPrescriptionItem` (`id`, `prescriptionId`, `category RehabPrescriptionCategory`, `name @db.VarChar(200)`, `timing @db.VarChar(200)`, `sortOrder`).
  - `OutcomeAssessment` (`id`, `tenantId`, `patientId`, `authorId`, `appointmentId?`, `tool AssessmentTool`, `customToolName? @db.VarChar(120)`, `score Decimal(8,2)`, `maxScore Decimal(8,2)`, `painLevel Int`, `painAtRest? Int`, `painWithMovement? Int`, `aggravatingFactors? @db.VarChar(1000)`, `easingFactors? @db.VarChar(1000)`, `symptomPattern? SymptomPattern`, `therapistNotes?`, `bodyMapMarkers? Json`, `recordedAt`, `createdAt`, `updatedAt`).
  - `AssessmentCustomView` (`id`, `assessmentId`, `viewKey @db.VarChar(64)`, `name @db.VarChar(120)`, `storageKey @db.VarChar(256) @unique`, `mimeType @db.VarChar(64)`, `fileSizeBytes Int`, `sortOrder Int`).

### 6.2 Design Rules
- **Separate Prescriptions (Locked #4):** Existing `src/modules/prescriptions/` (clinical drug prescriptions) is untouched. `RehabPrescriptionsModule` is patient-scoped (`appointmentId` optional) with full CRUD and `@AuditsClinicalAccess('REHAB_PRESCRIPTION')`. DTO accepts grouped arrays `{ medications, advices, machines, exercises, otherNotes, prescribedAt? }` requiring at least 1 item across the 4 lists.
- **Outcome Assessments & BodyMap:**
  - Strict DTO validation on `bodyMapMarkers`: `Record<viewKey, Array<{ dx: 0..1, dy: 0..1, type: 'DOT' | 'CIRCLE' | 'CROSS', colorHex: string }>>` (max 200 markers per view).
  - Custom anatomical views use RustFS (`{tenantId}/body_map_image/{patientId}/{fileId}.{jpg|png}`) verified via `StorageService.verifyObject` (prefix + JPEG/PNG magic bytes) — never Base64 in PostgreSQL. Reads attach fresh 15-minute presigned GET URLs.
  - `GET /patients/:patientId/assessments` returns paginated items plus computed `progression` summary (`availableTools[]`, `latestScore`, `previousScore`, `improvementPct`).
  - Clinical access audited via `@AuditsClinicalAccess('OUTCOME_ASSESSMENT')`; reads scoped to `ADMIN`, treating/authored `DOCTOR`, and self `PATIENT`.

### 6.3 Endpoints (`/api/v1`)
| Method | Path | Roles | Audit | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/patients/:patientId/rehab-prescriptions` | `ADMIN`, treating/authored `DOCTOR`, self `PATIENT` | `REHAB_PRESCRIPTION` | List patient rehab prescriptions |
| `POST` | `/patients/:patientId/rehab-prescriptions` | `DOCTOR`, `ADMIN` | — | Create rehab prescription |
| `GET` | `/rehab-prescriptions/:prescriptionId` | `ADMIN`, treating/authored `DOCTOR`, self `PATIENT` | `REHAB_PRESCRIPTION` | Read single rehab prescription |
| `PATCH` | `/rehab-prescriptions/:prescriptionId` | author `DOCTOR`, `ADMIN` | — | Update rehab prescription |
| `DELETE` | `/rehab-prescriptions/:prescriptionId` | author `DOCTOR`, `ADMIN` | — | Delete rehab prescription |
| `GET` | `/patients/:patientId/assessments` | `ADMIN`, treating/authored `DOCTOR`, self `PATIENT` | `OUTCOME_ASSESSMENT` | List assessments (`?tool=`) + progression delta + presigned custom view URLs |
| `POST` | `/patients/:patientId/assessments` | `DOCTOR`, `ADMIN` | — | Create outcome/BodyMap assessment + attach confirmed `BODY_MAP_IMAGE` views |
| `GET` | `/assessments/:assessmentId` | `ADMIN`, treating/authored `DOCTOR`, self `PATIENT` | `OUTCOME_ASSESSMENT` | Read single assessment with presigned URLs |
| `PATCH` | `/assessments/:assessmentId` | author `DOCTOR`, `ADMIN` | — | Update assessment, markers, or custom views |
| `DELETE` | `/assessments/:assessmentId` | author `DOCTOR`, `ADMIN` | — | Delete assessment |

### 6.4 Files & Tasks
- **Create:** `src/modules/rehab-prescriptions/*`, `src/modules/outcome-assessments/*`, `test/integration/{rehab-prescriptions,outcome-assessments}.integration.spec.ts`.
- **Modify:** `prisma/schema.prisma`, `src/modules/patients/*` (wire `latestAssessment` into `GET /patients/:patientId`), `src/i18n/{en,ar}/*`, `src/app.module.ts`.
- [ ] Create migration `rehab_prescriptions_and_outcome_assessments`.
- [ ] Implement `RehabPrescriptionsModule` CRUD + clinical-access audit tests.
- [ ] Implement `OutcomeAssessmentsModule` CRUD + BodyMap marker validator + RustFS custom view verification + progression calculator.

### 6.5 Exit Criteria
- `RehabPrescription` CRUD works independently without altering clinical `Prescription` immutability; BodyMap custom views reject unconfirmed/cross-tenant/non-image keys and return valid presigned GET URLs; Flutter's Prescriptions tab, Assessments chart, and BodyMap editor work end-to-end.

---

## Phase 7 — Clinic Overview Dashboard, Global Search & Notifications

**Goal:** Power `flexa-main`'s main `DashboardPage` (KPIs, today's floor schedule, recent attended patients, alerts), header global search overlay, and notification bell.

### 7.1 Schema & Migration (`YYYYMMDD_add_app_notifications`)
- **New Enum:** `NotificationType { FOLLOW_UP_CREATED, FOLLOW_UP_DUE, PACKAGE_LOW_SESSIONS, SYSTEM_ALERT }`.
- **New Model:** `AppNotification` (`id`, `tenantId`, `recipientUserId?`, `recipientRole?`, `type NotificationType`, `referenceId?`, `title`, `body`, `readAt?`, `createdAt`, indexes on `[tenantId, recipientUserId, createdAt(sort: Desc)]` and `[tenantId, recipientRole, createdAt(sort: Desc)]`).

### 7.2 Design Rules
- **Clinic Overview (`GET /dashboards/overview`):**
  - Query: `date?: YYYY-MM-DD` (defaults to clinic-local today), `clinicId?: UUIDv4`.
  - Redis-cached 60s under `dash:overview:{tenantId}:{clinicId ?? 'all'}:{date}` with generation bump on appointment/patient/doctor mutations.
  - Returns `{ date, clinicId, summary: { todaySessions, totalDoctors, totalPatients, availableSlotsToday }, todayFloorSchedule: AppointmentView[], recentAttendedPatients: [...], generatedAt }`.
  - `availableSlotsToday` is computed cleanly using the existing `generateSlots` engine across active doctors in scope (replacing Flutter's hardcoded `(totalDoctors * 8) - todaySessions` formula).
- **Global Search (`GET /search`):**
  - Query: `q` (2..100 chars), `limit` (1..20, default 5 per entity).
  - Returns `{ patients, doctors, therapyCategories }` strictly scoped to `auth.tenantId` (non-clinical summary fields only).
- **Notifications (`NotificationsModule`):**
  - `FollowUpReminderScheduler` emits tenant-scoped `AppNotification` rows alongside `FollowUpNotification`.
  - Package completion (Phase 5) can emit `PACKAGE_LOW_SESSIONS` when remaining sessions reach `<= 2`.

### 7.3 Endpoints (`/api/v1`)
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/dashboards/overview` | `ADMIN`, `RECEPTIONIST`, `DOCTOR` | Clinic KPIs, today's hydrated floor schedule, recent attended patients |
| `GET` | `/search` | `ADMIN`, `RECEPTIONIST`, `DOCTOR` | Unified tenant search across patients, doctors, therapy categories |
| `GET` | `/notifications` | Authenticated | Paginated caller notifications (`unreadOnly?`) |
| `PATCH` | `/notifications/:notificationId/read` | Authenticated | Mark single notification read |
| `POST` | `/notifications/read-all` | Authenticated | Mark all caller notifications read |

### 7.4 Files & Tasks
- **Create:** `src/modules/dashboards/{overview.controller.ts,overview.service.ts,overview-cache.ts,dto/overview.query-dto.ts}`, `src/modules/search/*`, `src/modules/notifications/*`, `test/integration/overview-search-notifications.integration.spec.ts`.
- **Modify:** `prisma/schema.prisma`, `src/modules/follow-ups/follow-up-reminder.service.ts`, `src/modules/dashboards/dashboards.module.ts`, `src/i18n/{en,ar}/*`, `src/app.module.ts`, `docs/application-structure.md`, `docs/postman-user-tour.md`.
- [ ] Create migration `add_app_notifications`.
- [ ] Implement `GET /dashboards/overview` + tenant-scoped Redis cache.
- [ ] Implement `GET /search`.
- [ ] Implement `NotificationsModule` and hook into `FollowUpReminderScheduler`.
- [ ] Update `docs/application-structure.md` and `docs/postman-user-tour.md`.

### 7.5 Exit Criteria
- All active clinical screens in `flexa-main` are backed by live API endpoints with zero SQLite/mock dependencies left; all docs reflect the live route catalog.

---

## Deferred — Post-Integration ERP Roadmap (Out of Scope)

To be planned separately after Phases 1–7 are integrated with `flexa-main`:
- **Billing, Invoicing & Saudi ZATCA Phase 2:** Patient invoices, CPT line items, payments, PDF generation, backend UBL XML signing/clearance/QR TLV.
- **Accounting & EOD Reconciliation:** Chart of Accounts, Journal Entries, Fiscal Period Locks, Financial Statements (P&L, Balance Sheet, Trial Balance, Aging Receivables, Tax Summary), EOD Cash Drawer shifts.
- **Point of Sale (POS):** Catalog, Checkout (Cash/Card/Insurance/Split), Receipts, PIN-override Refunds.
- **Inventory & Procurement:** Master Inventory stock/COGS, Suppliers/Vendors, Purchase Orders & Receiving, Equipment/Modality calibration & issue tracking.
- **Intake & SOAP Mockups:** 3-step Patient Intake wizard (consents/digital signature) and standalone Initial Clinical Evaluation ROM table.

---

## Global Quality Gates (Required After Every Phase)

Every new user-facing error or validation key must be added to both `src/i18n/en/*.json` and `src/i18n/ar/*.json` (`test/unit/i18n-parity.spec.ts` enforces parity).

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run test:integration
npm run test:e2e
```

---

## Frontend (`flexa-main`) Integration Checklist

Once Phases 1–7 land in `clinics-api`, update `flexa-main` as follows:
1. **Auth & Tenant Context:** Add `tenantSlug` on `LoginPage`, persist `accessToken` + `renewalToken`, add Dio `401` auto-refresh interceptor (`POST /api/v1/auth/renew`), and send `x-custom-lang`.
2. **Clinic Context:** Load `GET /api/v1/clinics` after login, hold the active `clinicId` (with a clinic switcher when multiple clinics exist), and pass `clinicId` to rooms, slots, appointments, and overview dashboard calls.
3. **Strict Booking Flow:** Select `Doctor` (`GET /doctors`) -> `Date` -> pick a real slot from `GET /doctors/:id/available-slots?clinicId=...&date=...&roomId=...` instead of arbitrary free-time + duration pickers.
4. **UUID Foreign Keys:** Replace string-name lookups (`therapistName`, `referringPhysician`, `patientCategory`) with UUIDs (`doctorId`, `referringDoctorId`, `therapyCategoryId`, `roomId`).
5. **RustFS Uploads:** Replace local file paths (`medicalReports`, including `.dcm`) and Base64 strings (`customViews[].imageBytes`) with the presigned upload flow (`upload-permissions` -> `PUT` -> `confirm` -> attach).
6. **Status Mapping:** Map UI labels `Attended` <-> `COMPLETED` and `Dismissed` <-> `NO_SHOW` (or `CANCELLED`), keeping `SCHEDULED`, `WAITING`, and `IN_PROGRESS` 1:1.
