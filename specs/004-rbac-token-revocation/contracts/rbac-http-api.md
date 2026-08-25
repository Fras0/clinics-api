# Contract: RBAC & Sign-Out HTTP API

Feature: `004-rbac-token-revocation` | Base path: `/api/v1` | Date: 2026-08-25

Extends `specs/003-jwt-authentication/contracts/auth-http-api.md`. The uniform error
envelope (`statusCode`, `message`, `error`, `timestamp`, `path`) and per-request locale
resolution (`x-custom-lang`, then `Accept-Language`, default English) are unchanged.
New error category in the global filter taxonomy: **`FORBIDDEN` (403)** — rendered from
`messageKey` exactly like existing categories.

## Enforcement pipeline (every route)

1. `JwtAuthGuard` (global): `@Public()` opt-out → else verify Bearer access credential →
   consult revocation registry for the credential's `jti`.
2. `RolesGuard` (global, runs after authentication): no role metadata ⇒ any authenticated
   role passes; declared roles not containing the caller's role ⇒ 403.

Precedence is fixed: authentication/revocation failures answer 401 even when a role
mismatch would also apply.

## Universal rejection matrix (all protected routes)

| Status | When | Body |
|--------|------|------|
| 401 | No credential / malformed header / expired / tampered / **revoked** credential / revocation store unavailable (fail-closed) | envelope, `error: "AUTHENTICATION_ERROR"`, message: localized `auth.access_invalid` — identical for every cause |
| 403 | Authenticated but role not among declared `@Roles(...)` | envelope, `error: "FORBIDDEN"`, message: localized `auth.forbidden` — body never discloses required roles or resource existence |

## POST /auth/signout — protected

Immediately revokes the PRESENTED access credential (only it — lineage/renewal behavior
unchanged). Requires valid, unrevoked credentials like any protected route.

**Request**: empty body. Header: `Authorization: Bearer <accessToken>`

**Responses**

| Status | When | Body |
|--------|------|------|
| 200 | Credential verified and blocklisted (effective ≤ 1 s) | `{ "signedOut": true }` |
| 401 | Missing/expired/tampered credential — or ALREADY-REVOKED credential (double sign-out) | universal 401 envelope above |

Every subsequent presentation of the revoked credential to ANY protected route returns
401 until its natural expiry, including after service restarts.

## Role-declared capability probe (non-production)

| Route | Access |
|-------|--------|
| `GET /demo/admin-only` | `@Roles('ADMIN')`; module only mounted when `NODE_ENV !== 'production'` |

Used by integration tests and quickstart to exercise the full four-role matrix without
inventing business endpoints. Returns `200 { "ok": true, "role": "<caller role>" }` when
authorized; otherwise follows the universal matrix.

## Localization matrix

| Outcome key | EN | AR |
|-------------|----|----|
| `errors.auth.access_invalid` (401, unchanged) | "Your session is invalid or has expired. Please sign in again" | existing Arabic text |
| `errors.auth.forbidden` (403, NEW) | "You do not have permission to perform this action" | "لا تملك الإذن للقيام بهذا الإجراء" |

Missing/unsupported locale ⇒ English. Parity enforced by `test/unit/i18n-parity.spec.ts`.

## Security-event log contract (server-side only, FR-011)

Single-line structured entries on stdout; never include token material:

```text
event=auth_denied reason=no_credential|invalid_credential|revoked|revocation_check_unavailable path=… credentialId=…|none
event=authz_forbidden userId=… role=… requiredCount=N path=…
event=session_revoked userId=… sessionId=… credentialId=… ttlSeconds=…
```
