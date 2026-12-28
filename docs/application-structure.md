# Clinics API — Application Structure

This document describes the current structure of **clinics-api**: a NestJS modular monolith for clinic scheduling, clinical records, file storage, dashboards, authentication, and operations.

Related reading:

- Setup and a short API overview: [`README.md`](../README.md)
- Manual route walkthrough: [`docs/postman-user-tour.md`](./postman-user-tour.md)
- Feature specifications: [`specs/`](../specs)
- Interactive catalog (when enabled): `GET /api/docs`

---

## 1. What the application is

| Item | Value |
| --- | --- |
| Runtime | Node.js 24, TypeScript strict |
| Framework | NestJS 11 on Express |
| Architecture | Modular monolith |
| Business HTTP prefix | `/api/v1` |
| Health probes | Unversioned: `/health`, `/health/live`, `/health/ready` |
| Catalog | `/api/docs`, `/api/docs-json`, `/api/docs-yaml` |
| System of record | PostgreSQL 16 via Prisma 7 |
| Cache, locks, revocation, rate limits | Redis 7 |
| Object store | RustFS (S3-compatible) via AWS SDK v3 |
| Locales | English and Arabic |

The process never applies schema changes at boot. Migrations and seeding are explicit operator commands.

---

## 2. Runtime topology

```text
Client / Postman / Swagger UI
            |
            v
     clinics-api (NestJS)
        |        |         |
        v        v         v
   PostgreSQL   Redis    RustFS
   (records)  (cache,   (files)
               locks,
               revocation,
               rate limits)
```

Local development (`docker compose up -d`) starts only the three stores. The API runs on the host with `npm run start:dev`.

Production (`docker compose -f docker-compose.prod.yml up -d --build`) runs the API container together with the stores. Migrations remain a separate `prisma migrate deploy` step.

---

## 3. Repository layout

```text
clinics-api/
├── src/                      Application source
│   ├── main.ts               Process entry: env validation, OTEL, Nest boot
│   ├── app.module.ts         Root module wiring
│   ├── configure-http-app.ts Prefix, request id, rate limit, catalog mount
│   ├── config/               Environment schema and typed configuration
│   ├── common/               Cross-cutting HTTP, auth, logging, audit, time
│   ├── modules/              Feature and infrastructure modules
│   ├── i18n/                 English and Arabic message catalogs
│   ├── openapi/              Error-envelope model for the catalog
│   └── observability/        Optional OpenTelemetry export
├── prisma/
│   ├── schema.prisma         Relational model
│   ├── migrations/           Versioned schema changes
│   └── seed.ts               Admin + non-production sample data
├── test/
│   ├── unit/                 Pure logic and isolated units
│   ├── integration/          Real stores via Testcontainers
│   ├── e2e/                  Startup and production Compose smoke
│   └── setup/                Shared test boot helpers
├── specs/                    Spec Kit feature artifacts (001–010)
├── docs/                     Operator and integrator documents
├── docker-compose.yml        Local stores only
├── docker-compose.prod.yml   Production API + stores
├── Dockerfile                Multi-stage Node 24 image
├── .env.example              Documented environment defaults
└── package.json              Scripts and dependencies
```

---

## 4. Process bootstrap

`src/main.ts` starts in this order:

1. Load and validate the whole environment. Invalid settings abort with one aggregate report.
2. Optionally start OpenTelemetry when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
3. Create the Nest application with the JSON logger.
4. Apply Helmet. Content-Security-Policy is disabled while the catalog UI is enabled.
5. Call `configureHttpApp`: trusted proxy, `/api/v1` prefix, request-id middleware, catalog rate limit, then either mount Swagger or return `docs.unavailable`.
6. Enable shutdown hooks. `SIGTERM` / `SIGINT` drain in-flight work within `GRACEFUL_SHUTDOWN_TIMEOUT_MS`.
7. Listen on `PORT` (default `3000`).

Module teardown order is the reverse of import order in `AppModule`: HTTP drain, then Prisma disconnect, then Redis quit.

---

## 5. Request pipeline

Every HTTP request passes through these layers:

```text
Helmet
  → request-id middleware (X-Request-Id, OpenTelemetry span, AsyncLocalStorage)
  → rate-limit middleware (skip / catalog / credential / clinic buckets)
  → JwtAuthGuard (unless @Public())
  → RolesGuard (if @Roles(...) is declared)
  → I18nValidationPipe (DTO validation, localized field messages)
  → controller
  → service
  → ClinicalAuditInterceptor (for @AuditsClinicalAccess(...) reads)
  → RequestLogInterceptor
  → HttpExceptionFilter (uniform localized error envelope)
```

Authentication is secure-by-default. A route is public only when marked `@Public()`. Role checks run after authentication, so a revoked credential answers `401` even when a role mismatch would also apply.

Locale is resolved from `x-custom-lang`, then `Accept-Language`, with English as the fallback.

Error bodies use one envelope:

```json
{
  "statusCode": 429,
  "message": "Too many requests. Try again in 12 seconds.",
  "error": "RATE_LIMITED",
  "timestamp": "2026-12-26T16:00:00.000Z",
  "path": "/api/v1/auth/login",
  "details": { "retryAfterSeconds": 12 }
}
```

Error categories: `VALIDATION_ERROR`, `NOT_FOUND`, `INTERNAL_SERVER_ERROR`, `AUTHENTICATION_ERROR`, `CONFLICT`, `FORBIDDEN`, `SERVICE_UNAVAILABLE`, `RATE_LIMITED`.

---

## 6. Root module

`src/app.module.ts` imports configuration, i18n, scheduling, infrastructure, and feature modules.

| Import | Role |
| --- | --- |
| `ConfigModule` + `ConfigurationModule` | Validated environment and frozen `APP_CONFIG` snapshot |
| `I18nModule` | JSON catalogs under `src/i18n/{en,ar}` |
| `LoggingModule` | Global `JsonLogger` |
| `ScheduleModule` | Cron jobs |
| `RedisModule` | Connection, cache, distributed locks |
| `PrismaModule` | PostgreSQL client |
| `UsersModule` | Account provisioning and password hashing |
| `AuthModule` | Register, login, renew, sign-out |
| `ClinicsModule` | Clinics and receptionist assignments |
| `SchedulingModule` | Working windows, time-off, available slots |
| `ClinicalAuditModule` | Clinical-read audit writer |
| `MedicalRecordsModule` | Records, history, late-entry grants |
| `PrescriptionsModule` | Issue, read, cancel |
| `FollowUpsModule` | Flag, pending queue, link, dismiss, reminders |
| `StorageModule` | Presigned upload and confirm |
| `RadiologyModule` | Attach and list radiology files |
| `DiagnosticDiagramsModule` | Line, bar, and radar charts |
| `AppointmentsModule` | Book, list, reschedule, cancel, status, history |
| `DashboardsModule` | Doctor day view and admin analytics |
| `AuditModule` | Admin audit query and retention job |
| `HealthModule` | Health, live, and ready probes |
| `DemoModule` | Development/test only; omitted in production |

Global providers registered on the root module:

| Provider | Purpose |
| --- | --- |
| `I18nValidationPipe` | Boundary validation |
| `HttpExceptionFilter` | Uniform error envelope |
| `JwtAuthGuard` | Bearer access credential |
| `RolesGuard` | Role authorization |
| `ClinicalAuditInterceptor` | Clinical-read audit |
| `RequestLogInterceptor` | Structured request completion logs |
| `RateLimitMiddleware` | Per-client sliding windows |

---

## 7. Configuration

Files:

| File | Purpose |
| --- | --- |
| `src/config/env.schema.ts` | Zod schema for every environment variable |
| `src/config/env.validation.ts` | Aggregate parse and startup report |
| `src/config/configuration.ts` | Frozen `ApplicationConfiguration` |
| `src/config/configuration.module.ts` | Global `APP_CONFIG` provider |
| `.env.example` | Documented defaults |

Required at boot: `DATABASE_URL`, `REDIS_URL`, `AUTH_JWT_SECRET`, `AUTH_JWT_RENEWAL_SECRET`. Access and renewal secrets must be distinct and at least 32 characters.

Production additionally refuses placeholder JWT secrets, `rustfsadmin` storage credentials, and a missing `REDIS_PASSWORD`. When `API_DOCS_ENABLED` is unset, the catalog is on outside production and off in production.

---

## 8. Shared components (`src/common`)

### Authentication and authorization

| Component | File | Purpose |
| --- | --- | --- |
| `JwtAuthGuard` | `guards/jwt-auth.guard.ts` | Verifies the access JWT, checks Redis revocation, loads the live account, rejects suspended users and sessions issued before `sessionsInvalidBefore` |
| `RolesGuard` | `guards/roles.guard.ts` | Enforces `@Roles(...)` against the authenticated role |
| `@Public()` | `decorators/public.decorator.ts` | Opts a route out of the global JWT guard |
| `@Roles(...)` | `decorators/roles.decorator.ts` | Declares allowed roles; invalid role names fail at startup |
| `@CurrentAuth()` | `decorators/current-auth.decorator.ts` | Injects `AuthContext` (`userId`, `role`, `sessionId`, `jti`, `exp`) |

### HTTP boundary

| Component | File | Purpose |
| --- | --- | --- |
| `I18nValidationPipe` | `pipes/i18n-validation.pipe.ts` | `class-validator` with whitelist, forbid unknown fields, localized messages |
| `HttpExceptionFilter` | `filters/http-exception.filter.ts` | Maps domain errors and Nest exceptions to the envelope |
| `resolveRequestLocale` | `locale.ts` | `en` / `ar` resolution |
| Pagination | `pagination.ts`, `dto/pagination.query-dto.ts` | 1-based pages, default size 20, max 100 |

### Rate limiting

| Component | File | Purpose |
| --- | --- | --- |
| `classifyRequest` | `rate-limit/rate-limit.classify.ts` | Maps method+path to `skip`, `catalog`, `credential`, or `clinic` |
| `RateLimitService` | `rate-limit/rate-limit.service.ts` | Redis sorted-set sliding window (60 seconds) |
| `RateLimitMiddleware` | `rate-limit/rate-limit.middleware.ts` | Consumes the bucket; credential routes fail closed if Redis is down |
| `normalizeClientAddress` | `rate-limit/client-address.ts` | Uses Express `req.ip`; IPv4-mapped IPv6 becomes IPv4 |

Health probes skip limiting. Catalog browsing uses `RATE_LIMIT_DOCS_MAX` (default 300). Register/login/renew use `RATE_LIMIT_CREDENTIAL_MAX` (default 5). Other business routes use `RATE_LIMIT_CLINIC_MAX` (default 100).

### Logging and request context

| Component | File | Purpose |
| --- | --- | --- |
| `requestIdMiddleware` | `logging/request-id.middleware.ts` | Accepts or mints `X-Request-Id` |
| `request-context.ts` | `logging/request-context.ts` | AsyncLocalStorage for request, user, session, and credential ids |
| `JsonLogger` | `logging/json-logger.ts` | Structured logs; redacts secrets and clinical text |
| `RequestLogInterceptor` | `logging/request-log.interceptor.ts` | Logs method, path, status, and duration |

### Clinical access and audit

| Component | File | Purpose |
| --- | --- | --- |
| `isTreatingDoctor` | `access/treating-doctor.ts` | True when a non-cancelled appointment pairs that doctor with that patient |
| `@AuditsClinicalAccess(...)` | `audit/clinical-audit.decorator.ts` | Marks auditable clinical reads |
| `ClinicalAuditInterceptor` | `audit/clinical-audit.interceptor.ts` | Writes `GRANTED` or `REFUSED` rows; patients reading their own records are not audited on success |
| `ClinicalAuditService` | `audit/clinical-audit.service.ts` | Appends `ClinicalAccessAudit`; write failure fails the read closed |
| `ClinicalAuditContext` | `audit/clinical-audit-context.ts` | Request-scoped subject patient id |

Audited resources: `MEDICAL_RECORD`, `MEDICAL_HISTORY`, `PRESCRIPTION`, `FOLLOW_UP`, `RADIOLOGY_RECORD`, `DIAGNOSTIC_DIAGRAM`.

### Time and vitals

| Component | File | Purpose |
| --- | --- | --- |
| `clinic-time.ts` | `time/clinic-time.ts` | Sole Luxon boundary for clinic-local IANA timezone arithmetic |
| `vital-ranges.ts` | `vitals/vital-ranges.ts` | Closed measurement bounds used by medical-record DTOs |

---

## 9. Infrastructure modules

### Prisma (`src/modules/prisma`)

| Component | Purpose |
| --- | --- |
| `PrismaModule` | Global module |
| `PrismaService` | Connects on init, disconnects on destroy, `runInTransaction` for multi-step writes |

No DDL runs inside the application.

### Redis (`src/modules/redis`)

| Component | Purpose |
| --- | --- |
| `RedisService` | Shared ioredis client; offline commands fail immediately |
| `CacheService` | `set` / `get` / `del` / `expire` / `incrementBy` |
| `DistributedLockService` | `SET NX PX` try-locks with holder tokens |
| `CACHE_STORE` | Port used by the revocation registry |

Redis is used for access-token revocation, session revocation, booking locks, dashboard caches, rate-limit windows, and job locks.

### Health (`src/modules/health`)

| Route | Auth | Behavior |
| --- | --- | --- |
| `GET /health` | Public | `healthy` / `degraded` / `unhealthy`. Database down ⇒ unhealthy. Redis down ⇒ degraded. HTTP 503 only when unhealthy |
| `GET /health/live` | Public | Process liveness; no dependency checks |
| `GET /health/ready` | Public | Ready only when PostgreSQL and Redis are both up |

### Observability (`src/observability/otel.ts`)

When `OTEL_EXPORTER_OTLP_ENDPOINT` is set, the process exports traces and metrics for HTTP, Express, Redis, AWS SDK, and Prisma. Request ids are attached to the active span.

### OpenAPI (`src/openapi`, `src/configure-http-app.ts`)

The catalog documents live routes, bearer auth, locale headers, and the error envelope. It never grants access.

---

## 10. Feature modules

Roles used below: `ADMIN`, `DOCTOR`, `RECEPTIONIST`, `PATIENT`. Unless noted, routes require a valid access credential. Paths are under `/api/v1`.

### 10.1 Users (`src/modules/users`)

No HTTP controller. Used by auth and the seeder.

| Component | Purpose |
| --- | --- |
| `UsersService` | Provisions accounts, canonicalizes email, requires patient/doctor profiles, rejects suspended accounts |
| `PasswordHashService` | bcrypt cost 12; minimum password length 8 |

### 10.2 Auth (`src/modules/auth`)

| Component | Purpose |
| --- | --- |
| `AuthController` | HTTP surface |
| `AuthService` | Register, login, renew, current session, sign-out |
| `TokenService` | Signs and verifies access and renewal JWTs with distinct secrets |
| `SessionRegistryService` | PostgreSQL session lineage and renewal-credential rotation |
| `RevocationRegistryService` | Redis blocklist for access `jti` and signed-out session ids |

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Public | Register a patient |
| `POST` | `/auth/login` | Public | Sign in |
| `POST` | `/auth/renew` | Public | Rotate the renewal credential |
| `GET` | `/auth/me` | Bearer | Current session |
| `POST` | `/auth/signout` | Bearer | End the current session lineage |

Renewal replay revokes the whole session lineage. Sign-out revokes the session, not only the presented access token.

### 10.3 Clinics (`src/modules/clinics`)

| Component | Purpose |
| --- | --- |
| `ClinicsController` / `ClinicsService` | Create, list, read, update clinics |
| `ReceptionistAssignmentsController` / `ReceptionistAssignmentsService` | Replace and list receptionist clinic assignments |

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/clinics` | `ADMIN` | Create a clinic |
| `GET` | `/clinics` | Authenticated | List clinics |
| `GET` | `/clinics/:clinicId` | Authenticated | Read one clinic |
| `PATCH` | `/clinics/:clinicId` | `ADMIN` | Update a clinic |
| `PUT` | `/receptionists/:userId/clinics` | `ADMIN` | Replace assignment list |
| `GET` | `/receptionists/:userId/clinics` | `ADMIN`, or the receptionist reading their own list | List assignments |

### 10.4 Scheduling (`src/modules/scheduling`)

| Component | Purpose |
| --- | --- |
| `SchedulesController` / `SchedulesService` | Weekly windows and time-off |
| `SlotsController` / `SlotsService` | On-read availability |
| `slot-generation.ts` | Pure slot generation from windows, busy intervals, and now |

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/doctors/me/schedule` | `DOCTOR` | Create own weekly window |
| `DELETE` | `/doctors/me/schedule/:windowId` | `DOCTOR` | Delete own window |
| `POST` | `/doctors/me/time-off` | `DOCTOR` | Create own time-off |
| `DELETE` | `/doctors/me/time-off/:timeOffId` | `DOCTOR` | Delete own time-off |
| `POST` | `/doctors/:doctorId/schedule` | `ADMIN` | Create a window for a doctor |
| `GET` | `/doctors/:doctorId/schedule` | Authenticated | Read a doctor schedule |
| `DELETE` | `/doctors/:doctorId/schedule/:windowId` | `ADMIN` | Delete a window |
| `POST` | `/doctors/:doctorId/time-off` | `ADMIN` | Create time-off for a doctor |
| `DELETE` | `/doctors/:doctorId/time-off/:timeOffId` | `ADMIN` | Delete time-off |
| `GET` | `/doctors/:doctorId/available-slots` | Authenticated | Free slots for a clinic-local date |

### 10.5 Appointments (`src/modules/appointments`)

| Component | Purpose |
| --- | --- |
| `AppointmentsController` / `AppointmentsService` | Book, list, read, reschedule, cancel, change status |
| `BookingLockService` | Redis try-lock per doctor and start instant; lock-store outage fails closed with `503` |
| `AppointmentHistoryService` | Append-only appointment events |
| `appointment-access.ts` | Read/cancel/status scope |
| `appointment-policy.ts` | Patient cutoff, no-show timing, booking horizon |
| `appointment-transitions.ts` | Legal status edges |

Single occupancy for a doctor and start time is enforced by a PostgreSQL partial unique index on active statuses (`SCHEDULED`, `IN_PROGRESS`).

Legal status edges:

- `SCHEDULED` → `IN_PROGRESS`, `CANCELLED`, `NO_SHOW`
- `IN_PROGRESS` → `COMPLETED`
- `COMPLETED`, `CANCELLED`, `NO_SHOW` are terminal

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/appointments` | `PATIENT`, `RECEPTIONIST` | Book |
| `GET` | `/appointments` | Authenticated, scoped | List |
| `GET` | `/appointments/:appointmentId` | Authenticated, scoped | Read one |
| `GET` | `/appointments/:appointmentId/history` | Authenticated, scoped | Event history |
| `PATCH` | `/appointments/:appointmentId/reschedule` | `PATIENT`, `RECEPTIONIST`, `ADMIN` | Reschedule |
| `PATCH` | `/appointments/:appointmentId/cancel` | `PATIENT`, `DOCTOR`, `RECEPTIONIST`, `ADMIN` | Cancel |
| `PATCH` | `/appointments/:appointmentId/status` | `DOCTOR`, `ADMIN` | Status change |

### 10.6 Medical records (`src/modules/medical-records`)

| Component | Purpose |
| --- | --- |
| `MedicalRecordsController` / `MedicalRecordsService` | Create, amend, addendum, read, revisions |
| `MedicalHistoryController` / `MedicalHistoryService` | Patient history |
| `LateEntryController` / `LateEntryService` | Admin grant after the creation deadline |
| `MedicalRecordRevisionsService` | Append-only amendment snapshots |
| `clinical-access.ts` | Who may read clinical content |
| `record-window.ts` | Creation deadline and amendment window |

Clinical read rules:

- `ADMIN`: full
- `PATIENT`: own records
- `DOCTOR`: treating doctor only
- `RECEPTIONIST`: visit facts only, never clinical fields; prescriptions at an assigned clinic may be read in full

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/medical-records` | `DOCTOR` | Create a record on an in-progress or completed visit |
| `PATCH` | `/medical-records/:recordId` | `DOCTOR` | Amend within the amendment window |
| `POST` | `/medical-records/:recordId/addenda` | `DOCTOR` | Append an addendum |
| `GET` | `/medical-records/:recordId` | Authenticated, scoped | Read one record |
| `GET` | `/medical-records/:recordId/revisions` | Authenticated, scoped | Amendment history |
| `GET` | `/patients/:patientId/medical-history` | Authenticated, scoped | Patient history |
| `POST` | `/appointments/:appointmentId/late-entry-grant` | `ADMIN` | Authorize late record creation |

### 10.7 Prescriptions (`src/modules/prescriptions`)

| Component | Purpose |
| --- | --- |
| `PrescriptionsController` / `PrescriptionsService` | Issue, read, list, cancel |

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/medical-records/:recordId/prescriptions` | `DOCTOR` | Issue |
| `GET` | `/prescriptions/:prescriptionId` | Authenticated, scoped | Read one |
| `GET` | `/medical-records/:recordId/prescriptions` | Authenticated, scoped | List for a record |
| `PATCH` | `/prescriptions/:prescriptionId/cancel` | `DOCTOR`, `ADMIN` | Cancel |

### 10.8 Follow-ups (`src/modules/follow-ups`)

| Component | Purpose |
| --- | --- |
| `FollowUpsController` / `FollowUpsService` | Flag, pending queue, read, dismiss |
| `FollowUpLinkService` | Link a pending follow-up to a later appointment |
| `FollowUpNotificationsService` | In-process outbox rows (`CREATED`, `SCHEDULED`, `CANCELLED`, `DUE_REMINDER`) |
| `FollowUpReminderService` / `FollowUpReminderScheduler` | Due reminders every 5 minutes |
| `follow-up-schedule.ts` | Recommended date and overdue/due rules |
| `follow-up-transitions.ts` | `PENDING` → `SCHEDULED` or `CANCELLED`; `SCHEDULED` → `PENDING` |

There is no HTTP route to send a reminder. Reminder emission is an in-process job.

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/medical-records/:recordId/follow-up` | `DOCTOR` | Flag a follow-up |
| `GET` | `/follow-ups/pending` | `RECEPTIONIST`, `ADMIN`, `DOCTOR` | Pending queue |
| `POST` | `/follow-ups/:followUpId/link` | `RECEPTIONIST`, `ADMIN`, `PATIENT` | Link to an appointment |
| `PATCH` | `/follow-ups/:followUpId/dismiss` | `DOCTOR`, `ADMIN` | Dismiss |
| `GET` | `/follow-ups/:followUpId` | Authenticated, scoped | Read one |

### 10.9 Storage (`src/modules/storage`)

| Component | Purpose |
| --- | --- |
| `StorageController` / `StorageService` | Upload permission and confirm |
| `ObjectStorage` | Port: presign PUT/GET, head, read prefix, ensure bucket |
| `RustfsObjectStorage` | S3 adapter; one client for the in-network endpoint, one for public presign |
| `storage-key.ts` | Key shape `{radiology\|lab_test}/{patientId}/{fileId}.{jpg\|png\|pdf}` |
| `magic-bytes.ts` | JPEG, PNG, and PDF signature check |
| `display-name.ts` | Display-name cleaning |
| `content-disposition.ts` | Download filename header, including Arabic names |

Upload flow: request a presigned PUT, upload directly to RustFS, then confirm. Allowed types: JPEG, PNG, PDF. Categories: `RADIOLOGY`, `LAB_TEST`.

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/storage/upload-permissions` | `DOCTOR`, `ADMIN`, `RECEPTIONIST` | Issue a presigned upload |
| `POST` | `/storage/files/confirm` | `DOCTOR`, `ADMIN`, `RECEPTIONIST` | Confirm the uploaded object |

A confirmed lab-test file has no list or download route. Radiology download URLs are issued when listing radiology records.

### 10.10 Radiology (`src/modules/radiology`)

| Component | Purpose |
| --- | --- |
| `RadiologyController` / `RadiologyListController` | Attach, replace impression, archive/restore, list |
| `RadiologyService` | Persistence, download URLs, access checks |
| `radiology-access.ts` | List scope and mutate rules |

List scope: admin and patient see all; a treating doctor sees all; a non-treating doctor sees authored-only; others see none. Impression replacement and archive are limited to the author or an administrator.

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/radiology-records` | `DOCTOR`, `ADMIN` | Attach a confirmed radiology object |
| `PATCH` | `/radiology-records/:recordId/impression` | `DOCTOR`, `ADMIN` | Replace impression |
| `PATCH` | `/radiology-records/:recordId/status` | `DOCTOR`, `ADMIN` | Archive or restore |
| `GET` | `/patients/:patientId/radiology-records` | `PATIENT`, `DOCTOR`, `ADMIN` | List with a fresh download URL |

Impression history is stored on every replace. There is no public revisions list.

### 10.11 Diagnostic diagrams (`src/modules/diagnostic-diagrams`)

| Component | Purpose |
| --- | --- |
| `DiagnosticDiagramsController` / `DiagnosticDiagramListController` | Create and list |
| `DiagnosticDiagramsService` | Persistence and access |
| `diagram-rules.ts` | Dataset rules for line, bar, and radar charts |

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/diagnostic-diagrams` | `DOCTOR`, `ADMIN` | Create a chart |
| `GET` | `/patients/:patientId/diagnostic-diagrams` | `PATIENT`, `DOCTOR`, `ADMIN` | List, optionally filtered by category |

### 10.12 Dashboards (`src/modules/dashboards`)

| Component | Purpose |
| --- | --- |
| `DoctorDayController` / `DoctorDayService` | Doctor daily schedule view |
| `DoctorDayCache` | Redis copy with a generation key; TTL 60 seconds |
| `AdminAnalyticsController` / `AdminAnalyticsService` | Volume, utilization, popular start times |
| `AdminAnalyticsCache` | Redis review cache; TTL 300 seconds |
| `dashboard-day.ts`, `dashboard-dates.ts`, `dashboard-utilization.ts`, `admin-analytics.query.ts` | Assembly and query helpers |

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/dashboards/doctor/daily` | `DOCTOR` | Doctor day view |
| `GET` | `/dashboards/admin/analytics` | `ADMIN` | Admin analytics |

### 10.13 Audit (`src/modules/audit`)

| Component | Purpose |
| --- | --- |
| `ClinicalAuditQueryController` / `ClinicalAuditQueryService` | Admin list of clinical-access rows |
| `ClinicalAuditRetentionScheduler` | Daily deletion of rows older than `CLINICAL_AUDIT_RETENTION_YEARS` (default 7) |

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/admin/clinical-access-audits` | `ADMIN` | Query audit rows |

### 10.14 Demo (`src/modules/demo`)

Mounted only when `NODE_ENV` is not `production`.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/demo/validate` | Public | Validation contract probe |
| `GET` | `/demo/fault` | Public | Internal-fault envelope probe |
| `GET` | `/demo/admin-only` | `ADMIN` | RBAC matrix probe |

---

## 11. Data model

Source of truth: `prisma/schema.prisma`.

### Enums

| Enum | Values |
| --- | --- |
| `Role` | `ADMIN`, `DOCTOR`, `RECEPTIONIST`, `PATIENT` |
| `AccountStatus` | `ACTIVE`, `SUSPENDED` |
| `CredentialStatus` | `ACTIVE`, `ROTATED`, `REVOKED` |
| `Weekday` | Monday–Sunday |
| `AppointmentStatus` | `SCHEDULED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `NO_SHOW` |
| `AppointmentEventType` | `BOOKED`, `RESCHEDULED`, `CANCELLED`, `STATUS_CHANGED` |
| `FollowUpStatus` | `PENDING`, `SCHEDULED`, `CANCELLED` |
| `PrescriptionStatus` | `ISSUED`, `CANCELLED` |
| `FollowUpNotificationType` | `CREATED`, `SCHEDULED`, `CANCELLED`, `DUE_REMINDER` |
| `ClinicalAccessOutcome` | `GRANTED`, `REFUSED` |
| `ScanType` | `XRAY`, `MRI`, `CT_SCAN`, `ULTRASOUND` |
| `RadiologyFileStatus` | `AVAILABLE`, `ARCHIVED` |
| `DiagramCategory` | `LINE_CHART`, `BAR_CHART`, `RADAR_CHART` |

### Tables

| Model | Purpose |
| --- | --- |
| `User` | Account, role, status, `sessionsInvalidBefore` |
| `PatientProfile` | Patient name and phone |
| `DoctorProfile` | Doctor name and specialty |
| `AuthSession` | Session lineage |
| `RenewalCredential` | Hashed renewal proof and rotation chain |
| `Clinic` | Location, timezone, active flag |
| `DoctorWorkingWindow` | Weekly availability at a clinic |
| `DoctorTimeOff` | Time-off interval |
| `ReceptionistClinicAssignment` | Receptionist ↔ clinic |
| `Appointment` | Booked visit |
| `AppointmentEvent` | Appointment history |
| `MedicalRecord` | Visit clinical record and vitals |
| `MedicalRecordRevision` | Amendment snapshots |
| `MedicalRecordAddendum` | Post-window notes |
| `MedicalRecordLateEntryGrant` | Admin late-entry authorization |
| `Prescription` / `PrescriptionItem` | Issued medications |
| `FollowUp` / `FollowUpNotification` | Follow-up workflow and outbox |
| `ClinicalAccessAudit` | Clinical-read audit trail |
| `RadiologyRecord` / `RadiologyImpressionRevision` | Scan metadata and impression history |
| `DiagnosticDiagram` / `LineChartPoint` / `ChartItem` | Chart datasets |

### Migrations

| Migration | Adds |
| --- | --- |
| `20260824131800_init` | Foundation |
| `20260824160427_init_users_and_roles` | Users and roles |
| `20260824173811_init_auth_sessions` | Auth sessions |
| `20260825180000_init_scheduling_appointments` | Clinics, schedules, appointments |
| `20260827100000_init_clinical_records` | Records, prescriptions, follow-ups, audit |
| `20261114120000_init_radiology_diagrams` | Radiology and diagrams |
| `20261226120000_user_sessions_invalid_before` | Session invalidation watermark |

Apply with `npm run db:migrate` (`prisma migrate deploy`) or `npm run db:migrate:dev` locally.

### Seed

`npm run db:seed` creates the admin from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`. Outside production it also creates doctor, receptionist, and patient accounts, `Seed Maadi Physio Center` (`Africa/Cairo`), and a Monday 09:00–13:00 window with 30-minute slots.

---

## 12. Background jobs

Both jobs take a Redis lock so only one API instance runs them.

| Job | Schedule | Lock | Work |
| --- | --- | --- | --- |
| Follow-up reminders | Every 5 minutes | `job:follow-up-reminders` | Emit `DUE_REMINDER` for pending follow-ups whose lead time has arrived |
| Clinical audit retention | Daily at midnight | `job:clinical-audit-retention` | Delete audit rows older than the retention window |

If the lock store is unavailable, the job is skipped and logged.

---

## 13. External stores

### PostgreSQL

- Local Compose: `postgres:16` on host port `5432`
- Production Compose: named volume `postgres-data`; credentials from the environment
- Connection: `DATABASE_URL`

### Redis

- Local Compose: `redis:7` published as host port `6437` → container `6379`, AOF enabled
- Production Compose: `requirepass` from `REDIS_PASSWORD`; not published
- Connection: `REDIS_URL`

### RustFS

- Image: `rustfs/rustfs:1.0.5`
- API: port `9000`
- Local console: port `9001` (not published in production)
- Settings: `STORAGE_ENDPOINT`, `STORAGE_PUBLIC_ENDPOINT`, `STORAGE_BUCKET`, keys, region, path-style, CORS, presign expiry, max file size

---

## 14. Internationalization

Catalogs:

- `src/i18n/en/errors.json`, `src/i18n/en/validation.json`
- `src/i18n/ar/errors.json`, `src/i18n/ar/validation.json`

`test/unit/i18n-parity.spec.ts` fails if a key exists in one language and not the other. Nest copies these JSON files into `dist` via `nest-cli.json`.

---

## 15. Tests

| Suite | Command | What it covers |
| --- | --- | --- |
| Unit | `npm test` | Pure functions, guards, tokens, caches, env |
| Integration | `npm run test:integration` | Real PostgreSQL, Redis, and RustFS via Testcontainers; full Nest app |
| E2E | `npm run test:e2e` | Startup validation abort; production Compose smoke |
| All gates | `npm run test:all` | Unit + integration + e2e |

Helpers:

- `test/setup/containers.ts` — start disposable stores
- `test/setup/migrations.ts` — `prisma migrate deploy` against the test database
- `test/setup/nest-app.ts` — boot the real `AppModule`
- `test/integration/helpers/` — clinical fixtures, direct upload, horizon dates

Quality gates before merge: `typecheck`, `lint`, `format:check`, unit, integration, e2e.

---

## 16. Deployment artifacts

| File | Purpose |
| --- | --- |
| `Dockerfile` | deps → build (`prisma generate`, `nest build`) → runner as user `node` |
| `docker-compose.yml` | Local PostgreSQL, Redis, RustFS |
| `docker-compose.prod.yml` | API + stores; API healthcheck hits `/health/ready`; catalog off by default |
| `.dockerignore` | Keeps the image context small |

The production API container does not migrate or seed on boot.

---

## 17. Feature specifications

Each folder under `specs/` holds `spec.md`, `plan.md`, `tasks.md`, `quickstart.md`, `data-model.md`, `research.md`, and HTTP/internal contracts.

| Spec | Topic |
| --- | --- |
| `001-foundation-infrastructure` | Nest bootstrap, Prisma, Redis, health, i18n, errors |
| `002-user-domain-seeding` | Users, profiles, seeder |
| `003-jwt-authentication` | Register, login, renew, sessions |
| `004-rbac-token-revocation` | Roles, sign-out, revocation |
| `005-appointment-scheduling-engine` | Clinics, schedules, slots, appointments |
| `006-clinical-records-followups` | Records, prescriptions, follow-ups, audit writes |
| `007-radiology-diagnostic-diagrams` | Storage, radiology, diagrams |
| `008-dashboards-analytics` | Doctor day and admin analytics |
| `009-docs-throttling-docker` | Catalog, rate limits, production Compose |
| `010-hardening-session-observability` | Session hardening, health probes, logs, OTEL, audit query |

Engineering principles live in `.specify/memory/constitution.md`.

---

## 18. Component index by source folder

```text
src/
├── main.ts
├── app.module.ts
├── configure-http-app.ts
├── config/
│   ├── env.schema.ts
│   ├── env.validation.ts
│   ├── configuration.ts
│   └── configuration.module.ts
├── common/
│   ├── access/treating-doctor.ts
│   ├── audit/                  clinical-read audit
│   ├── decorators/             Public, Roles, CurrentAuth
│   ├── dto/pagination.query-dto.ts
│   ├── filters/http-exception.filter.ts
│   ├── guards/                 JwtAuthGuard, RolesGuard
│   ├── locale.ts
│   ├── logging/                request id, JSON logger, request logs
│   ├── pagination.ts
│   ├── pipes/i18n-validation.pipe.ts
│   ├── rate-limit/             classify, consume, middleware
│   ├── time/clinic-time.ts
│   └── vitals/vital-ranges.ts
├── modules/
│   ├── appointments/
│   ├── audit/
│   ├── auth/
│   ├── clinics/
│   ├── dashboards/
│   ├── demo/
│   ├── diagnostic-diagrams/
│   ├── follow-ups/
│   ├── health/
│   ├── medical-records/
│   ├── prescriptions/
│   ├── prisma/
│   ├── radiology/
│   ├── redis/
│   ├── scheduling/
│   ├── storage/
│   └── users/
├── i18n/{en,ar}/
├── openapi/error-envelope.dto.ts
└── observability/otel.ts
```


---

## Multi-Tenancy, Auth Lifecycle, Practice Catalog & Doctors Directory (`011`)

- **Platform Tenants (`TenantsModule` — `@Roles('SUPER_ADMIN')`)**:
  - `POST /api/v1/platform/tenants` — atomically provisions a tenant and its initial `ADMIN`
  - `GET /api/v1/platform/tenants` & `GET /api/v1/platform/tenants/:tenantId` — list/inspect tenants
  - `PATCH /api/v1/platform/tenants/:tenantId` — rename or suspend/reactivate (suspension advances `sessionsInvalidBefore` and deletes tenant `AuthSession` rows)
  - `POST /api/v1/platform/tenants/:tenantId/admins/:userId/password-reset-token` — `SUPER_ADMIN` lockout recovery for tenant `ADMIN`
- **Multi-Tenant Auth & Self-Service (`AuthModule`)**:
  - `POST /api/v1/auth/login` & `POST /api/v1/auth/register` resolve `tenantSlug` from body (precedence) or `X-Tenant-Slug` header; `SUPER_ADMIN` signs in without a slug.
  - `GET /api/v1/auth/me` (enriched tenant, advisory `mustChangePassword`, unified profile, `assignedClinicIds`), `PATCH /api/v1/auth/me`, `PATCH /api/v1/auth/password`, `POST /api/v1/auth/reset-password` (credential rate-limit bucket), `POST /api/v1/auth/logout` / `signout` (deletes `AuthSession` row).
- **Practice Staff Directory (`UsersModule` — `@Roles('ADMIN')`, tenant-scoped)**:
  - `POST /api/v1/users`, `GET /api/v1/users`, `PATCH /api/v1/users/:userId/status`, `POST /api/v1/users/:userId/password-reset-token`
- **Practice Catalog & Doctors Directory (tenant-scoped)**:
  - `GET/POST/PATCH/DELETE /api/v1/therapy-categories`
  - `GET/POST/PATCH/DELETE /api/v1/treatment-packages`
  - `GET/POST/GET:id/PATCH:id/DELETE:id /api/v1/doctors` (batched Monday–Sunday UTC workload metrics, patient-omitted `assignedPatients`, future-appointment deactivation guard)
- **Cross-Store Isolation & CORS**:
  - Exact-origin CORS configured via `CORS_ORIGINS`; Redis locks/caches and RustFS keys (`{tenantId}/{category}/{patientId}/{fileId}.{ext}`) are strictly tenant-prefixed.
