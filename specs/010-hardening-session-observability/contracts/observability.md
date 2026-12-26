# Contract: Request Identity, Logs, and Traces

**Feature**: `010-hardening-session-observability`

## Request identifier

Every response includes `X-Request-Id`.

| Incoming header | Behaviour |
|---|---|
| Absent | Generate a UUID |
| 1–128 characters of `A–Z`, `a–z`, `0–9`, `-`, `_` | Reuse it |
| Empty, longer than 128, or any other character | Ignore it and generate a UUID |

The chosen value is attached to every operational log line for that request and, when tracing is on, to the active span.

## JSON log line

Stdout, one JSON object per line. No local log file is the operational record.

Required on every line: `time`, `level`, `service` (`clinics-api`), `instance`, `env`.

Request completion also includes `requestId`, `method`, `route`, `statusCode`, `durationMs`, and `userId`, `sessionId`, `credentialId` when known.

Auth, rate-limit, dependency, and job lines also include `event`. Job skip events are `job_skipped` and `job_lock_unavailable`.

Never log passwords, raw access tokens, raw renewal tokens, clinical notes, diagnoses, prescription text, or file bytes.

## Traces and metrics

When `OTEL_EXPORTER_OTLP_ENDPOINT` is set, traces and metrics export over OTLP to that collector. Instrumented calls: HTTP, Prisma, Redis, S3/RustFS. The active span carries `requestId`.

When the variable is unset, the API still serves requests and still emits request IDs and JSON logs.
