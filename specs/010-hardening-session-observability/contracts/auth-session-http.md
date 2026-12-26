# Contract: Session HTTP

**Feature**: `010-hardening-session-observability`

Existing auth routes stay in place. This feature changes what sign-out, renew, and protected requests do. Error bodies remain the standard localized envelope.

## `POST /api/v1/auth/signout`

Protected. Requires a valid, unrevoked access credential.

**Success `200`**: `{ "signedOut": true }`

On success the clinic system:

- blocklists the presented access `jti` until that token expires
- revokes every outstanding renewal credential of that session
- marks the session id revoked for the access-token lifetime

**After success**:

- the presented access token is `401` `auth.access_invalid`
- any earlier access token from the same session is `401`
- `POST /api/v1/auth/renew` with that session's renewal token is `401` `auth.renewal_invalid`
- another independent session of the same account still works

If revocation cannot be recorded, sign-out does not report success.

A missing, expired, or already-revoked access credential is `401`.

## `POST /api/v1/auth/renew`

Public. Body remains the renewal credential.

Renewal is refused with `401` `auth.renewal_invalid` when the session was signed out, the account is missing, the account is not `ACTIVE`, the credential was issued before `sessionsInvalidBefore`, or any existing renewal failure applies. The response does not say which cause occurred.

## Protected requests

Every non-public route still requires a bearer access credential. After cryptographic verification the guard also requires:

- the `jti` is not revoked
- the `sid` is not revoked
- the live user exists, is `ACTIVE`, and still has the token role
- the token `iat` is not earlier than `sessionsInvalidBefore`

Any failure is `401` `auth.access_invalid`.

## Credential verification

Access and renewal verification accept only HS256.
