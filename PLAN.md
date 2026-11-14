# Clinic Management System Backend — Executive Summary & Spec Kit Roadmap

## 1. Executive Summary

### 1.1 Project Overview
The **Clinic Management System Backend** is an enterprise-grade, multi-tenant capable API platform designed to automate clinical workflows, patient scheduling, medical records management, diagnostic diagram visualizations, and administrative analytics. Built with performance, strict data integrity, and privacy standards (e.g., HIPAA compliance principles) in mind, the platform enforces strict Role-Based Access Control (RBAC) and full internationalization (i18n) across all user interactions.

### 1.2 Technology Stack Justification
* **Framework**: **NestJS (TypeScript)** — Selected for its modular architecture, dependency injection, native support for microservices/pipes/guards, and enterprise maintenance standards.
* **Database**: **PostgreSQL + Prisma ORM** — PostgreSQL provides ACID transactions, relational integrity for appointments and medical records, row-level locking for concurrency, and native `jsonb` support for flexible diagnostic test diagram payloads. Prisma provides type-safe database queries and automated schema migration management.
* **Cache & Session Management**: **Redis** — Used for JWT revocation blocklists, distributed locks for appointment time slots, and high-speed caching for analytics dashboards and doctor availability.
* **File Storage**: **RustFS (S3-compatible object storage, Apache 2.0)** accessed through **AWS SDK v3** — Presigned URL direct client uploads/downloads for PDF documents and images (radiology scans, lab reports). `StorageService` is provider-agnostic: only environment variables change if the endpoint is ever pointed at AWS S3 or another S3-compatible server. MinIO is **not** used anywhere in this project.
* **Internationalization**: `nestjs-i18n` — Intercepts all validation errors, custom exceptions, and system responses to serve localized error and success messages based on client request headers (e.g., `Accept-Language: ar` / `en`).
* **Testing & Quality**: **Jest + Supertest + Testcontainers** — Strict Unit, Integration, and End-to-End (E2E) test coverage following Test-Driven Development (TDD) practices where domain contracts are established prior to implementation.

---

## 2. Spec Kit Development Workflow & OpenCode Integration

### 2.1 What is Spec Kit?
Spec Kit is a spec-driven development framework that replaces ambiguous, monolithic prompting with structured, versioned artifacts. Development is broken into four distinct agent steps for each micro-spec:
1. **`/speckit.specify`**: Generates a business specification file (`spec.md`) defining domain constraints, user stories, acceptance criteria, and explicit boundaries (Out-of-Scope).
2. **`/speckit.plan`**: Translates business intent into technical architecture (`plan.md`), defining DTO contracts, Prisma schemas, NestJS modules/guards, and error codes.
3. **`/speckit.tasks`**: Generates an atomic, step-by-step checklist (`tasks.md`) detailing TDD test creation and code implementation units.
4. **`/speckit.implement`**: Instructs the AI agent (OpenCode) to write tests, build code, and verify all tests pass against specified acceptance criteria.

### 2.2 Granular Spec Design Strategy
To ensure maximum precision and minimize AI agent drift, features are broken into **16 small, isolated micro-specs** across **6 logical phases**. Each spec focuses on a single module boundary, taking 1-2 hours of implementation time.

---

## 3. Phased Roadmap & Micro-Spec Index

| Phase | Spec ID | Title | Core Target |
| :--- | :--- | :--- | :--- |
| **Phase 0** | `SPEC-001` | Project Infrastructure & Prisma Setup | NestJS bootstrap, Prisma setup, environment management |
| | `SPEC-002` | Redis & Distributed Caching Layer | Redis Client, Cache Module, Lock Provider |
| | `SPEC-003` | Global i18n & Error Handling Interceptor | `nestjs-i18n`, custom exception filters, localized DTO errors |
| **Phase 1** | `SPEC-010` | User Domain & Seed Engine | User schemas, password hashing, database seeder |
| | `SPEC-011` | Authentication Endpoints (JWT & Refresh) | Register, Login, Refresh Tokens, Redis token storage |
| | `SPEC-012` | RBAC & Token Revocation Guard | `@Roles()` decorator, `RolesGuard`, logout & token blocklisting |
| **Phase 2** | `SPEC-020` | Clinic Locations & Doctor Schedules | Clinic entities, doctor availability windows, recurrent schedules |
| | `SPEC-021` | Slot Generation & Concurrency Locking | Free slot computation, Redis lock for race-condition prevention |
| | `SPEC-022` | Appointment Lifecycle State Machine | Booking, Rescheduling, Cancellation, and Completion flows |
| **Phase 3** | `SPEC-030` | EHR Clinical Notes & Visits History | Medical visit logs, diagnosis, treatment notes |
| | `SPEC-031` | Prescriptions Management | Medication items, dosage, instruction records |
| | `SPEC-032` | Follow-up Scheduling Engine | Direct follow-up link to prior visits, schedule trigger |
| **Phase 4** | `SPEC-040` | RustFS Object Storage & Presigned URLs | Secure upload URL generation, file type/size enforcement, upload verification |
| | `SPEC-041` | Radiology Scans & File Attachments | Radiology metadata, file status tracking, download links |
| | `SPEC-042` | Dynamic Test Diagrams Data Engine | `jsonb` diagram schemas, test result visualization payloads |
| **Phase 5** | `SPEC-050` | Doctor Daily Operational Dashboard | Real-time daily queue, patient summary, visit status counters |
| | `SPEC-051` | Admin Clinic Analytics Dashboard | Clinic revenue metrics, visit volume, cache invalidation |
| **Phase 6** | `SPEC-060` | Swagger Docs, Throttling & Dockerization | OpenAPI spec, rate limiting, Docker Compose production build (incl. RustFS) |

> **Project status**: Phases 0–3 are **completed**. Phase 4 is next. Phase 4 introduces RustFS as the object store; later specs must not reintroduce MinIO or AWS-specific assumptions.

---

## 4. Detailed Granular Specifications

---

### PHASE 0: FOUNDATION & INFRASTRUCTURE

#### `SPEC-001`: Project Infrastructure & Prisma Database Setup
* **Goal**: Establish the base NestJS repository, Prisma ORM, PostgreSQL connection, and config environment validation.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Set up base NestJS application with Prisma ORM, PostgreSQL database connection, ConfigModule validation using Zod, and healthcheck endpoints."
  ```
* **In Scope**:
  * NestJS CLI boilerplate cleanup and modular folder structure (`src/modules/`, `src/common/`).
  * `@nestjs/config` with Zod schema validation for `.env` variables (`DATABASE_URL`, `PORT`, `NODE_ENV`).
  * Prisma ORM installation, `schema.prisma` initialization, and database connection service (`PrismaService`).
  * Health check controller (`/health`) returning DB connectivity status.
* **Out of Scope**: User authentication, tables beyond standard health checks.
* **Key Deliverables & Schema**:
  * `PrismaService` extending `PrismaClient` with lifecycle hooks (`$connect`, `$disconnect`).
  * E2E test verifying `GET /health` returns `200 OK`.

#### `SPEC-002`: Redis & Distributed Caching Layer
* **Goal**: Integrate Redis for in-memory key-value caching and distributed lock acquisition.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Integrate Redis into NestJS using ioredis, providing a RedisModule, RedisService for key-value management, and a DistributedLockService."
  ```
* **In Scope**:
  * `RedisModule` wrapped as a global provider using `ioredis`.
  * `RedisService` providing `get`, `set`, `del`, `expire`, and atomic increment functions.
  * `DistributedLockService` supporting `acquireLock(key, ttlMs)` and `releaseLock(key)`.
* **Out of Scope**: Application-specific session caching or appointment logic.
* **Key Deliverables**:
  * Redis connection error resilience and auto-reconnect strategy.
  * Unit tests mocking Redis client and testing lock acquisition timeout handling.

#### `SPEC-003`: Global i18n & Error Handling Interceptor
* **Goal**: Configure multi-language message formatting for error and success responses.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Configure nestjs-i18n to support English (en) and Arabic (ar), with custom validation pipe translation and a global HTTP exception filter."
  ```
* **In Scope**:
  * `i18n` asset directory (`src/i18n/en/*.json`, `src/i18n/ar/*.json`).
  * Header-based language resolution (`HeaderResolver(['x-custom-lang', 'accept-language'])`).
  * Global `I18nValidationPipe` translating Class-Validator message keys.
  * Global `HttpExceptionFilter` formatting response output:
    ```json
    {
      "statusCode": 400,
      "message": "Localized error message here",
      "error": "Bad Request",
      "timestamp": "2026-08-24T10:00:00.000Z",
      "path": "/api/v1/auth/login"
    }
    ```
* **Out of Scope**: Frontend language toggle logic.
* **Key Deliverables**:
  * Integration tests asserting `Accept-Language: ar` returns Arabic error messages for invalid DTOs.

---

### PHASE 1: AUTHENTICATION & ROLE-BASED ACCESS CONTROL (RBAC)

#### `SPEC-010`: User Domain & Seed Engine
* **Goal**: Define PostgreSQL user models, roles, and database seeding scripts.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create Prisma User, Role, and Profile entities supporting four roles: ADMIN, DOCTOR, RECEPTIONIST, PATIENT. Include password hashing utility and database seeder."
  ```
* **In Scope**:
  * Prisma Enums: `Role { ADMIN, DOCTOR, RECEPTIONIST, PATIENT }`.
  * Prisma Models: `User`, `PatientProfile`, `DoctorProfile`.
  * Password hashing helper using `bcrypt` (minimum 12 salt rounds).
  * Database seed script (`prisma/seed.ts`) populating default Super Admin and test accounts.
* **Out of Scope**: Auth endpoints or token generation.
* **Key Deliverables**:
  * Prisma migration file `init_users_and_roles`.
  * Unit tests validating password hashing and verification functions.

#### `SPEC-011`: Authentication Endpoints (JWT & Refresh Token)
* **Goal**: Implement user registration, credential login, and refresh token rotation.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Build AuthController and AuthService supporting POST /auth/register, POST /auth/login, and POST /auth/refresh with JWT access and refresh token pairs."
  ```
* **In Scope**:
  * DTOs: `RegisterUserDto`, `LoginDto`, `RefreshTokenDto` with validation rules.
  * Short-lived JWT Access Token (15m) + Long-lived Refresh Token (7d).
  * Refresh token hash stored in PostgreSQL / Redis for revocation check.
  * Arabic and English authentication error translation keys (`auth.invalid_credentials`, `auth.user_exists`).
* **Out of Scope**: Social login, email verification flows.
* **Key Deliverables**:
  * `PassportJwtStrategy` extracting and validating JWT Bearer tokens.
  * Integration tests for registration, valid login, invalid password, and token refresh.

#### `SPEC-012`: RBAC Guards & Token Revocation Blocklist
* **Goal**: Enforce role authorizations and instant logout via Redis token blocklisting.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create @Roles() decorator, RolesGuard, JwtAuthGuard, and POST /auth/logout endpoint that blocklists JWT tokens in Redis until expiration."
  ```
* **In Scope**:
  * `@Roles(...roles: Role[])` custom metadata decorator.
  * `RolesGuard` comparing authenticated user role against required endpoint roles.
  * `POST /auth/logout` adding current access token JTI/signature to Redis blocklist.
  * `JwtAuthGuard` checking Redis blocklist before authorizing requests.
* **Out of Scope**: Dynamic database permission management beyond fixed Enum roles.
* **Key Deliverables**:
  * E2E tests verifying `PATIENT` role receives `403 Forbidden` when accessing `ADMIN` routes.
  * E2E tests verifying logged-out tokens return `401 Unauthorized`.

---

### PHASE 2: VISITS & CALENDAR APPOINTMENT ENGINE

#### `SPEC-020`: Clinic Locations & Doctor Schedules
* **Goal**: Model physical clinic locations and flexible doctor working hours.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create Clinic and DoctorSchedule modules allowing Admins to manage clinic locations and Doctors to define weekly availability slots and vacation blocks."
  ```
* **In Scope**:
  * Prisma Models: `Clinic`, `DoctorSchedule` (dayOfWeek, startTime, endTime, slotDurationMinutes), `DoctorUnavailability`.
  * Admin endpoints to create/update Clinics (`POST /clinics`, `GET /clinics`).
  * Doctor endpoints to configure working hours and custom time-off dates (`POST /doctors/me/schedule`).
* **Out of Scope**: Booking appointments.
* **Key Deliverables**:
  * Validation rules ensuring `startTime` < `endTime` and no overlapping schedule definitions.
  * Integration tests for schedule creation and lookup.

#### `SPEC-021`: Slot Generation & Concurrency Locking
* **Goal**: Compute available booking slots and implement Redis distributed locks during appointment creation.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create SlotService to calculate free doctor appointment slots for a given date, and implement distributed lock on doctor-time combination during booking."
  ```
* **In Scope**:
  * `GET /doctors/:id/available-slots?date=YYYY-MM-DD&clinicId=UUID`.
  * Algorithmic slot generation subtracting existing bookings and unavailability from working hours.
  * Redis lock key format: `lock:appointment:doctor:{id}:slot:{timestamp}` with 5-second TTL.
* **Out of Scope**: Payment gateway integration.
* **Key Deliverables**:
  * Slot generation utility handling multi-clinic schedule shifts.
  * Concurrency integration test using `Promise.all` simulating 10 parallel booking requests for 1 slot; exactly 1 succeeds and 9 fail with localized conflict error (`appointment.slot_already_booked`).

#### `SPEC-022`: Appointment Lifecycle State Machine
* **Goal**: Manage appointment status transitions (SCHEDULED, IN_PROGRESS, COMPLETED, CANCELLED).
* **OpenCode Command**:
  ```bash
  /speckit.specify "Build AppointmentController and AppointmentService managing booking, rescheduling, cancellation, and status transitions with role permissions."
  ```
* **In Scope**:
  * Prisma Model: `Appointment` (id, patientId, doctorId, clinicId, startTime, endTime, status, cancellationReason).
  * Enums: `AppointmentStatus { SCHEDULED, IN_PROGRESS, COMPLETED, CANCELLED, NO_SHOW }`.
  * Endpoints:
    * `POST /appointments` (Patients / Receptionists)
    * `PATCH /appointments/:id/reschedule`
    * `PATCH /appointments/:id/cancel`
    * `PATCH /appointments/:id/status` (Doctors / Admins)
* **Out of Scope**: Medical notes during visit.
* **Key Deliverables**:
  * State transition validator prohibiting invalid movements (e.g. `COMPLETED` -> `SCHEDULED`).
  * Integration tests verifying state transition constraints and role permissions.

---

### PHASE 3: PATIENT MEDICAL HISTORY & FOLLOW-UPS

#### `SPEC-030`: EHR Clinical Notes & Visits History
* **Goal**: Allow doctors to record visit notes, symptoms, diagnoses, and access complete patient medical history.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create MedicalRecord module allowing assigned Doctors to attach clinical notes, chief complaints, and diagnoses to completed appointments, and Patients to view their history."
  ```
* **In Scope**:
  * Prisma Model: `MedicalRecord` (appointmentId, patientId, doctorId, chiefComplaint, diagnosis, clinicalNotes, vitalsJson).
  * Endpoints:
    * `POST /medical-records` (Doctors only, requires appointment status `IN_PROGRESS` or `COMPLETED`).
    * `GET /patients/:id/medical-history` (Accessible by patient self, assigned doctors, and admins).
* **Out of Scope**: Billing or prescription inventory management.
* **Key Deliverables**:
  * Strict access control guard ensuring Patients cannot read other patients' medical history.
  * E2E tests validating medical record creation and authorization boundary.

#### `SPEC-031`: Prescriptions Management
* **Goal**: Enable doctors to issue digital prescriptions tied to a medical record.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Build Prescription module supporting medication items, dosage rules, frequency, duration, and doctor signature notes."
  ```
* **In Scope**:
  * Prisma Models: `Prescription`, `PrescriptionItem` (medicationName, dosage, frequency, durationDays, instructions).
  * Endpoints:
    * `POST /medical-records/:id/prescriptions` (Doctors).
    * `GET /prescriptions/:id` (Patient / Doctor / Receptionist).
* **Out of Scope**: Pharmacy integration or stock tracking.
* **Key Deliverables**:
  * DTO validation for array of prescription items.
  * Integration test for prescription creation attached to valid medical record.

#### `SPEC-032`: Follow-up Scheduling Engine
* **Goal**: Schedule required follow-up appointments directly linked to a primary clinical visit.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Build FollowUp module allowing doctors to flag an appointment for follow-up within N days and send automated reminder payloads."
  ```
* **In Scope**:
  * Prisma Model: `FollowUp` (originalAppointmentId, recommendedDate, reason, status, newAppointmentId).
  * Endpoint: `POST /appointments/:id/follow-up` (Doctor sets target timeframe and notes).
  * Query endpoint for Receptionists to view pending follow-ups needing slot confirmation: `GET /follow-ups/pending`.
* **Out of Scope**: External SMS/WhatsApp gateway execution (handled via mock events/logs).
* **Key Deliverables**:
  * Status tracking connecting original visit to subsequent booked appointment.
  * Unit tests validating follow-up date calculation.

---

### PHASE 4: RADIOLOGY & DIAGNOSTIC TEST DIAGRAMS

#### `SPEC-040`: RustFS Object Storage & Presigned URLs
* **Goal**: Provide secure, direct-to-storage presigned upload and download URLs for **PDF and image files** on a self-hosted **RustFS** (S3-compatible) server, plus server-side verification that an uploaded object matches what was authorized.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create StorageModule using AWS SDK v3 against a RustFS S3-compatible endpoint to generate presigned upload and download URLs with MIME type and file size constraints, and a verification method that checks the stored object after upload."
  ```
* **Infrastructure Decision (RustFS, not MinIO)**:
  * RustFS exposes the S3 API on port `9000` (path-style addressing) and a web console on port `9001`. Presigned GET/PUT URLs are supported.
  * Pin an exact stable image tag (>= 1.0.0 GA). **Never use `latest`** (the project publishes frequent preview builds).
  * RustFS is S3-compatible but not identical to AWS S3. ACLs are unsupported, so access control is done through private bucket + presigned URLs only. Anything advanced beyond presign/put/get/head/CORS must be validated against the pinned RustFS version before being relied on.
  * Default RustFS credentials (`rustfsadmin`/`rustfsadmin`) are acceptable for local dev only. The app must refuse to start in `NODE_ENV=production` if they are used.
* **In Scope**:
  * **Configuration (Zod-validated, extends SPEC-001 env schema)**:
    * `STORAGE_ENDPOINT` — internal URL the API uses for server-side calls (e.g. `http://rustfs:9000` in Docker).
    * `STORAGE_PUBLIC_ENDPOINT` — browser-reachable URL used **for signing presigned URLs** (e.g. `http://localhost:9000`). Defaults to `STORAGE_ENDPOINT`. Required because the signed `Host` must match the host the client actually calls.
    * `STORAGE_REGION` (default `us-east-1`), `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`.
    * `STORAGE_FORCE_PATH_STYLE` (default `true`), `STORAGE_PRESIGN_EXPIRY_SECONDS` (default `900`), `STORAGE_MAX_FILE_SIZE_BYTES` (default `52428800`, i.e. 50MB).
  * **`StorageService`** using `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`:
    * Two `S3Client` instances: internal (HeadObject, CreateBucket, etc.) and public (presigning only).
    * Client options: `forcePathStyle: true`, explicit `region`, and `requestChecksumCalculation: 'WHEN_REQUIRED'` / `responseChecksumValidation: 'WHEN_REQUIRED'` so recent SDK versions do not add default checksum parameters that S3-compatible servers may reject.
    * `createUploadUrl(...)`: presigned `PutObject` with `ContentType` **and** `ContentLength` included in the signature, so a client that sends a different type or size is rejected by storage.
    * `createDownloadUrl(key, { downloadFileName? })`: presigned `GetObject` (with `ResponseContentDisposition` when a filename is given), expiry 15 minutes.
    * `verifyObject(key, { mimeType, sizeBytes })`: `HeadObject` check that the object exists and size/content-type match; throws localized errors otherwise.
    * Idempotent bucket bootstrap on module init (`HeadBucket` → `CreateBucket`), bucket stays **private**.
    * Bucket CORS configured for the allowed frontend origins (methods `PUT`, `GET`, `HEAD`; expose `ETag`) so browsers can upload directly.
  * **Endpoint** `POST /storage/presigned-upload-url`
    * Body: `fileName`, `mimeType`, `sizeBytes`, `category` (`RADIOLOGY`, `LAB_TEST`), `patientId`.
    * Response: `{ uploadUrl, method: "PUT", headers: { "Content-Type": "..." }, storageKey, expiresAt }`.
    * Roles: `DOCTOR`, `RECEPTIONIST`, `ADMIN` (patients cannot request upload URLs in this phase).
  * **File validation**:
    * Allowed MIME types: `image/jpeg`, `image/png`, `application/pdf`.
    * Max size: configurable, default 50MB; `sizeBytes` must be > 0.
    * Extension is derived from the validated MIME type, never from the user-supplied file name.
  * **Storage key format**: `{category-lowercase}/{patientId}/{uuid-v4}.{ext}`. The user's original file name is never part of the key (stored as sanitized metadata in the DB by SPEC-041).
  * **i18n error keys (en + ar)**: `storage.invalid_mime_type`, `storage.file_too_large`, `storage.object_not_found`, `storage.upload_mismatch`.
* **Out of Scope**:
  * Streaming file buffers through the Node server (direct client-to-RustFS only).
  * DICOM files, multipart/resumable uploads, thumbnails or image processing, antivirus scanning.
  * Orphaned-object cleanup and bucket lifecycle rules (future spec).
  * A public download endpoint (download URLs are produced by SPEC-041 after its own authorization checks).
* **Key Deliverables**:
  * **Dev infrastructure**: `docker-compose.dev.yml` (or equivalent) with a pinned `rustfs` service, persistent volume, health check, and ports `9000`/`9001`; `.env.example` updated with all `STORAGE_*` variables. (Verify exact RustFS env var names and data-volume permissions against the pinned version's docs.)
  * **Unit tests** (mocked S3 client, e.g. `aws-sdk-client-mock`): key generation format, 900s expiry, signed `ContentType`/`ContentLength`, MIME and size rejection, `verifyObject` mismatch cases.
  * **Integration test with Testcontainers** running the real RustFS image: request presigned URL → real HTTP `PUT` → `verifyObject` passes → presigned `GET` returns identical bytes; a `PUT` with wrong `Content-Type` or wrong size is rejected.

#### `SPEC-041`: Radiology Scans & File Attachments
* **Goal**: Track medical radiology file records (PDF and image files), imaging metadata, and link verified files to patient records.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create RadiologyModule to store scan metadata (X-Ray, MRI, CT Scan, Ultrasound), RustFS storage keys, body part tags, and doctor impression notes, verifying the uploaded object before attaching it to a patient."
  ```
* **In Scope**:
  * Prisma Model: `RadiologyRecord` (id, patientId, doctorId, scanType, bodyPart, storageKey, originalFileName, mimeType, fileSizeBytes, status, impressionNotes, createdAt).
  * Enums: `ScanType { XRAY, MRI, CT_SCAN, ULTRASOUND }`, `RadiologyFileStatus { AVAILABLE, ARCHIVED }`.
  * Endpoints:
    * `POST /radiology-records` (Doctors / Admins): attach an already-uploaded file key to a patient. The service must:
      1. Verify `storageKey` starts with `radiology/{patientId}/` (prevents attaching another patient's file).
      2. Call `StorageService.verifyObject` (exists, size and MIME match); otherwise return a localized error.
      3. Persist the record with `status = AVAILABLE`.
    * `GET /patients/:id/radiology-records`: patient radiology list, each item including a **fresh 15-minute presigned download URL**. Authorization identical to SPEC-030 medical history (patient self, assigned doctors, admins).
* **Out of Scope**: DICOM viewer or DICOM parsing, server-side image rendering, deleting objects from storage.
* **Key Deliverables**:
  * Automated resolution of storage keys to temporary secure GET URLs in the API response (URLs are never persisted).
  * Integration test for radiology metadata creation (including rejection of a mismatched patient key prefix and of a non-existent object).
  * E2E test: patient can list own records, cannot read another patient's records.

#### `SPEC-042`: Dynamic Test Diagrams Data Engine
* **Goal**: Store structured diagnostic test diagram data (e.g., Blood Test trends, ECG waveforms, Growth charts) in PostgreSQL `jsonb` format.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Create DiagnosticDiagramModule using PostgreSQL jsonb columns to store schema-validated chart data structures for frontend visualization engines."
  ```
* **In Scope**:
  * Prisma Model: `DiagnosticDiagram` (patientId, testType, diagramCategory, datasetJson, referenceRangesJson, recordedAt).
  * Support diagram types: `LINE_CHART` (e.g. glucose over time), `BAR_CHART` (e.g. lipid panel), `RADAR_CHART` (e.g. multi-axis hormone levels).
  * DTO validation using Zod/Class-Validator for flexible dataset JSON structures.
  * Endpoints:
    * `POST /diagnostic-diagrams`
    * `GET /patients/:id/diagrams?category=LINE_CHART`
* **Out of Scope**: Server-side canvas image rendering.
* **Key Deliverables**:
  * Schema validation tests verifying JSON format correctness before DB insertion.
  * Performance indexing tests on PostgreSQL JSONB GIN index.

---

### PHASE 5: DASHBOARDS & ANALYTICS AGGREGATION

#### `SPEC-050`: Doctor Daily Operational Dashboard
* **Goal**: Provide an operational summary endpoint for doctors covering today's queue, pending notes, and patient statistics.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Build DoctorDashboardModule providing GET /dashboards/doctor/daily with today's appointments, completed vs remaining count, and pending medical records."
  ```
* **In Scope**:
  * Fast query aggregation joining `Appointment` and `MedicalRecord` for the current authenticated doctor and selected date.
  * Short-lived Redis cache (60 seconds) with tag invalidation when an appointment status updates.
  * Response structure:
    ```json
    {
      "summary": { "totalToday": 12, "completed": 5, "inProgress": 1, "remaining": 6 },
      "currentAppointment": { ... },
      "upcomingAppointments": [ ... ]
    }
    ```
* **Out of Scope**: Clinic financial summaries.
* **Key Deliverables**:
  * Unit tests validating calculation logic and cache hit/miss behavior.

#### `SPEC-051`: Admin Clinic Analytics Dashboard
* **Goal**: Provide high-level clinic metrics for administrators including total visits, revenue metrics, popular time slots, and doctor utilization rates.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Build AdminDashboardModule providing GET /dashboards/admin/analytics with date range filtering, clinic comparisons, and cached metric aggregation."
  ```
* **In Scope**:
  * Raw SQL/Prisma aggregations for visit volumes, cancellation rates, and doctor booking utilization percentage.
  * Redis caching (5-minute TTL) with explicit cache-busting on admin request (`?forceRefresh=true`).
  * Endpoints:
    * `GET /dashboards/admin/analytics?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&clinicId=UUID`
* **Out of Scope**: Exporting to PDF/Excel (handled in future reporting specs).
* **Key Deliverables**:
  * SQL optimization checks using indexed date range queries.
  * E2E tests validating role authorization (Only `ADMIN` role allowed).

---

### PHASE 6: TESTING, DOCUMENTATION & PRODUCTION HARDENING

#### `SPEC-060`: Swagger Docs, Throttling & Dockerization
* **Goal**: Polish API documentation using OpenAPI/Swagger, add rate limiting, and finalize containerized setup.
* **OpenCode Command**:
  ```bash
  /speckit.specify "Configure NestJS Swagger with JWT Bearer auth support, add @nestjs/throttler rate limiting, and write Dockerfile and docker-compose.yml for production deployment."
  ```
* **In Scope**:
  * `@nestjs/swagger` setup exposed at `/api/docs` with annotated DTOs and localized error responses.
  * `@nestjs/throttler` setup (e.g. max 100 requests per 1 minute per IP; auth endpoints capped at 5 attempts per 1 minute).
  * Multi-stage `Dockerfile` (build, prune, production runner using Node Alpine).
  * `docker-compose.yml` orchestrating API server, PostgreSQL 16, Redis 7, and **RustFS** (pinned image tag, named data volume, health check, credentials injected from environment/secrets, private bucket created by the API on startup). API `depends_on` RustFS with `condition: service_healthy`. `STORAGE_ENDPOINT` points to the internal service name and `STORAGE_PUBLIC_ENDPOINT` to the externally reachable address.
* **Out of Scope**: Kubernetes Helm charts.
* **Key Deliverables**:
  * E2E test verifying rate limit HTTP 429 response on exceeded threshold.
  * Clean `docker compose up` build verification, including a smoke test of the presigned upload/download round trip against the composed RustFS service.

---

## 5. Summary of Best Practices & Architectural Enforcements

1. **Strict Type Safety**: TypeScript strict mode enabled with zero implicit `any`.
2. **Database Integrity**: PostgreSQL handles relationships, foreign key constraints, and concurrency locks. Mongo was rejected due to lack of relational integrity for booking systems.
3. **Decoupled File Storage**: Binary medical files (PDFs and images) never touch backend memory; presigned URLs against the S3-compatible RustFS server ensure scalable direct uploads. Buckets are private, keys are server-generated (never from user file names), and every upload is verified (existence, size, MIME) before being linked to a patient record.
4. **Resilient Concurrency**: Redis locks prevent overbooking identical time slots across concurrent users.
5. **Localization First**: All exception messages are keyed and localized via `nestjs-i18n` from day one.
6. **TDD Flow**: Each micro-spec mandates unit/integration test specifications prior to writing business implementation code in OpenCode.