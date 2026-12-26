# Contract: Request Limit HTTP

**Feature**: `009-docs-throttling-docker`

Limits apply per normalized client address over a rolling 60-second span. Defaults: 100 clinic-operation requests, 5 credential attempts, 300 catalog requests. All three maxima and `RATE_LIMIT_ENABLED` are configurable.

## Classification

| Request | Bucket |
|---|---|
| `GET /health` | none |
| `/api/docs`, `/api/docs-json`, `/api/docs-yaml`, `/api/docs/*` | catalog |
| `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/renew` | clinic and credential |
| Every other request, including catalog trial calls to clinic routes | clinic |

`POST /api/v1/auth/signout` and `GET /api/v1/auth/me` are clinic operations, not credential attempts.

## Refusal: limit exceeded

**Status**: `429`

**Headers**: `Retry-After: <integer seconds>`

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

| Field | Rule |
|---|---|
| `message` | Localized `rateLimit.exceeded`, English default, Arabic when requested. Includes the wait. |
| `details.retryAfterSeconds` | Integer `>= 1`. Same value as `Retry-After`. |
| Remaining counts | Not returned |
| Credential refusal | Does not reveal whether the account or credential was valid |
| Side effect | The requested operation is not performed. A structured log line records client, bucket, and time |

The request that reaches a limit is handled. The next request of that kind is refused while the earlier hits remain inside the rolling span. A full allowance used at the end of a clock minute still blocks a request at the start of the next minute.

## Refusal: credential counting unavailable

When Redis cannot count, register, login, and renew answer:

**Status**: `503`

```json
{
  "statusCode": 503,
  "message": "Sign-in is temporarily unavailable. Please try again shortly.",
  "error": "SERVICE_UNAVAILABLE",
  "timestamp": "2026-12-26T16:00:00.000Z",
  "path": "/api/v1/auth/login"
}
```

Message key: `rateLimit.unavailable`. No session is created or renewed. Clinic operations, catalog browsing, and `GET /health` continue.

## Client identity

The limiter uses the address in [research.md](../research.md) Decision 3. With `TRUST_PROXY=false`, `X-Forwarded-For` is ignored.
