# clinics-api

Clinics platform API — NestJS modular monolith. Delivers foundation, auth/users,
clinic scheduling, clinical records, file storage, dashboards, an interactive
API catalog, per-client request limits, and a production Compose package.

## Prerequisites

- **Node.js 24 LTS** (`node -v` ≥ 24)
- **Docker** running (disposable backing stores + Testcontainers)
- npm (bundled)

## Quickstart

```bash
npm ci

cp .env.example .env    # then adjust values if needed

docker compose up -d    # postgres:16 on :5432, redis:7 on :6437, RustFS :9000/:9001
```

### Migrations — explicit command ONLY

```bash
npm run db:migrate        # prisma migrate deploy (test/staging/production)
npm run db:migrate:dev    # prisma migrate dev   (authoring migrations locally)
```

> **The application NEVER runs schema changes at boot (FR-022).**
> Migrations are versioned under `prisma/migrations/` and applied exclusively via the
> explicit commands above, by people or deployment pipelines — never automatically.

### Seed & start

```bash
npm run db:seed           # admin + doctor/receptionist/patient + sample clinic/window
npm run start:dev         # watch mode
curl -s http://localhost:3000/health
# → {"status":"healthy","components":{"database":"up","cacheLockStore":"up"}}
```

Business routes are namespaced under `/api/v1`; probe routes (`GET /health`) stay on the
un-versioned root path. The interactive catalog is at `/api/docs` (OpenAPI JSON at
`/api/docs-json`). It never grants access: protected trial calls still need a bearer
credential.

## Production package

Local `docker compose up -d` starts only the stores and may publish the RustFS console
on `9001`. Production uses a second Compose file that runs the API with its stores,
publishes the API port and RustFS `9000` only, and never migrates or seeds on boot:

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec api npx prisma migrate deploy
```

Supply production secrets from the environment, including `STORAGE_PUBLIC_ENDPOINT`
and non-default RustFS credentials.

## API surface (auth required unless noted)

| Group                    | Endpoints                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| Auth / users             | `POST /api/v1/auth/register`, `login`, `renew`, `sign-out`; `GET /api/v1/auth/me`                   |
| Clinics                  | `POST/GET/PATCH /api/v1/clinics`, `GET /api/v1/clinics/:id`                                         |
| Receptionist assignments | `PUT/GET /api/v1/receptionists/:userId/clinics`                                                     |
| Doctor schedules         | `POST/GET/DELETE /api/v1/doctors/me/schedule…`, admin `/doctors/:doctorId/…`, time-off siblings     |
| Available slots          | `GET /api/v1/doctors/:doctorId/available-slots?date=&clinicId=`                                     |
| Appointments             | `POST/GET /api/v1/appointments`, `GET …/:id`, `PATCH …/reschedule\|cancel\|status`, `GET …/history` |

**Single occupancy** for a doctor-and-time is enforced by a PostgreSQL **partial unique
index** on `(doctorId, startsAt)` for `SCHEDULED`/`IN_PROGRESS` rows — not by
application-level checks. A Redis try-lock sits in front for fast localized conflicts;
lock-store outage fails booking closed with `503`.

## Environment (appointment scheduling)

Optional overrides (defaults shown) — see `.env.example`:

| Variable                                    | Default |
| ------------------------------------------- | ------- |
| `APPOINTMENT_BOOKING_HORIZON_DAYS`          | `90`    |
| `APPOINTMENT_PATIENT_CANCEL_CUTOFF_MINUTES` | `120`   |
| `APPOINTMENT_SLOT_LOCK_TTL_MS`              | `5000`  |
| `APPOINTMENT_LIST_MAX_PAGE_SIZE`            | `100`   |

Also required: `DATABASE_URL`, `REDIS_URL`, `AUTH_JWT_SECRET`, `AUTH_JWT_RENEWAL_SECRET`.

## Environment (catalog and request limits)

Optional overrides (defaults shown) — see `.env.example`:

| Variable                     | Default |
| ---------------------------- | ------- |
| `API_DOCS_ENABLED`           | `true`  |
| `RATE_LIMIT_ENABLED`         | `true`  |
| `RATE_LIMIT_CLINIC_MAX`      | `100`   |
| `RATE_LIMIT_CREDENTIAL_MAX`  | `5`     |
| `RATE_LIMIT_DOCS_MAX`        | `300`   |
| `TRUST_PROXY`                | `false` |

## Quality gates (all required before merge)

```bash
npm run typecheck         # tsc --noEmit — strict-mode gate
npm run lint              # ESLint — zero-new-suppression policy
npm run format:check      # Prettier
npm test                  # unit tests
npm run test:integration  # Supertest + Testcontainers (real PostgreSQL & Redis)
npm run test:e2e          # full-app scenarios incl. broken-config startup abort
npm run test:all          # everything above, one command
```

Additional scripts: `build` (nest build), `start:prod` (node dist/main.js).

## Localization

Every user-facing message is keyed in `src/i18n/{en,ar}/`. Key parity is gated by
`test/unit/i18n-parity.spec.ts`. Request locale via `Accept-Language` or `x-custom-lang`
(fallback English).
