# Contract: Auth HTTP API

Feature: `003-jwt-authentication` | Base path: `/api/v1` | Date: 2026-08-24

All responses use the uniform error envelope (`statusCode`, `message`, `error`, `timestamp`, `path`) defined in `contracts/errors.md` (Phase 0). Localized via `x-custom-lang: ar` or `Accept-Language`; default English. Success bodies are JSON.

New error category added to the global filter taxonomy alongside the existing ones: `AUTHENTICATION_ERROR` (401) and `CONFLICT` (409) pass through pre-localized messages exactly like `VALIDATION_ERROR` does today.

## POST /auth/register — public

Creates a PATIENT account and returns session credentials immediately (no activation step).

**Request body**

```json
{
  "email": "sara@example.com",
  "password": "at-least-8-chars",
  "fullName": "Sara Ahmed",
  "phone": "+201234567890"
}
```

**Responses**

| Status | When | Body |
|--------|------|------|
| 201 | Account created | `{ "user": { "id", "email", "role": "PATIENT" }, "tokens": { "accessToken", "renewalToken } }` |
| 400 | Field violations (malformed email / missing name / short password / missing phone) | envelope, `error: "VALIDATION_ERROR"`, `message`: array of localized field messages |
| 409 | Email already registered | envelope, `error: "CONFLICT"`, `message`: localized `users.email_taken` text — no account details disclosed |

## POST /auth/login — public

**Request body**: `{ "email", "password" }`

**Responses**

| Status | When | Body |
|--------|------|------|
| 200 | Credentials valid, account ACTIVE | same shape as register success |
| 401 | Unknown email **or** wrong password **or** SUSPENDED account | **identical** envelope for all three: `error: "AUTHENTICATION_ERROR"`, `message`: localized `auth.invalid_credentials`. No content or timing signals distinguish causes |
| 400 | Malformed/missing fields | envelope, `error: "VALIDATION_ERROR"` |

## POST /auth/renew — public (authenticated by renewal credential)

**Request body**: `{ "renewalToken": "<raw renewal credential>" }`

**Responses**

| Status | When | Body |
|--------|------|------|
| 200 | Valid unused ACTIVE renewal proof | fresh pair, identical shape to login tokens block; presented record is ROTATED forever |
| 401 | Tampered / expired / unknown / already-rotated (**replay**) / lineage-revoked proofs | one generic envelope: `error: "AUTHENTICATION_ERROR"`, `message`: localized `auth.renewal_invalid` ("…sign in again"). Replay additionally revokes every record of the lineage server-side (response stays generic) |

## GET /auth/me — protected

Canonical protected interaction point enforcing FR-009.

**Request header**: `Authorization: Bearer <accessToken>`

**Responses**

| Status | When | Body |
|--------|------|------|
| 200 | Valid unexpired access credential | `{ "id", "email", "role", "sessionId" }` from verified claims + DB identity check |
| 401 | Missing / malformed / expired / tampered access credential | envelope, `error: "AUTHENTICATION_ERROR"`, message: localized `auth.access_invalid` |

All other routes are protected by default via the global guard; existing open routes (`/health`, demo validation routes outside production) carry `@Public()`.

## Localization matrix (FR-008)

Every client-facing outcome above resolves per request locale in BOTH `en` and `ar`; see [i18n-keys.md](./i18n-keys.md). Missing/unsupported locale ⇒ English.
