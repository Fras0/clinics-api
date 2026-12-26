# Contract: Internal Services

**Feature**: `010-hardening-session-observability`

Pure files import neither Nest nor Prisma unless noted. HTTP shapes are in the sibling contracts.

## `treating-doctor.ts`

`isTreatingDoctor(db, doctorId, patientId): Promise<boolean>`

True when a non-cancelled appointment pairs that doctor with that patient.

## `magic-bytes.ts`

`matchesDeclaredType(prefix: Uint8Array, mimeType: string): boolean`

JPEG, PNG, and PDF signatures only. A prefix shorter than the signature is a mismatch.

## `ObjectStorage.readPrefix`

`readPrefix(key: string, byteCount: number): Promise<Uint8Array | undefined>`

Ranged read. Missing object returns `undefined`. Does not return the full file.

## Session registry and revocation

- `revokeSession(sessionId)` marks that session's `ACTIVE` and `ROTATED` renewal rows `REVOKED`
- `revokeAllSessionsForUser(userId)` does the same for every lineage of that user
- Revocation registry adds `revokeSessionId(sessionId, ttlSeconds)` and `isSessionRevoked(sessionId)`
- Redis or registry failure throws the existing unavailable error; callers fail closed

## Request ID

`resolveRequestId(headerValue: string | undefined): string`

Implements the rules in [observability.md](./observability.md).

## Job locks

Schedulers call `DistributedLockService.acquire`. Held lock or Redis failure skips the job. They do not run unlocked.

## `configureHttpApp`

Also mounts request-id middleware, keeps Helmet in bootstrap, and excludes `health`, `health/live`, and `health/ready` from the `api/v1` prefix.
