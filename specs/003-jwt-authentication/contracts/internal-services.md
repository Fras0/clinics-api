# Contract: Auth Internal Services

Feature: `003-jwt-authentication` | Date: 2026-08-24

Module: `src/modules/auth`. Conventions follow `src/modules/users` (typed domain errors with `i18nKey`, flat service files, constructor-injected ports).

## TokenService

Signs and verifies both credential types.

```ts
interface AccessClaims { sub: string; role: Role; sid: string; jti: string; }
interface RenewalClaims { sub: string; sid: string; jti: string; typ: 'renewal'; }

class TokenService {
  signAccessToken(claims: AccessClaims, ttlSeconds: number): string;          // HS256, AUTH_JWT_SECRET
  signRenewalToken(claims: RenewalClaims, ttlSeconds: number): string;        // HS256, AUTH_JWT_RENEWAL_SECRET
  verifyAccess(token: string): AccessClaims;                                  // throws TokenInvalidError (expired/tampered/malformed/wrong type)
  verifyRenewal(token: string): RenewalClaims;                                // same; distinct secret + typ check
  digest(token: string): string;                                              // sha256 hex — the only persisted form
}
```

Errors thrown are typed (`TokenInvalidError`) — never raw library errors; no token contents leak into client responses or logs at warn/error level beyond jti/sid/userId identifiers.

## SessionRegistryService

Owns lineage + renewal-record lifecycle against PostgreSQL (system of record).

```ts
class SessionRegistryService {
  openSession(userId: string, renewalDigest: string, expiresAt: Date): Promise<{ sessionId: string; recordId: string }>;
    // creates AuthSession + first ACTIVE RenewalCredential in one transaction

  rotate(presentedRecordId: string, replacement: { id: string; digest: string; expiresAt: Date }):
    Promise<'ROTATED' | 'REPLAY'>;
    // transaction:
    //   UPDATE RenewalCredential SET status='ROTATED', consumedAt=now(), supersededById=:replacement.id
    //     WHERE id=:presentedRecordId AND status='ACTIVE';
    //   affected = 1 → insert replacement ACTIVE record; return 'ROTATED'
    //   affected = 0 → replay path: UPDATE ... SET status='REVOKED'
    //                  WHERE sessionId=(SELECT ...) AND status IN ('ACTIVE','ROTATED');
    //                  return 'REPLAY'

  findActiveByDigest(digest: string): Promise<RenewalCredential | null>;
}
```

Callers translate `'REPLAY'` into the generic renewal failure + server-side `auth.replay_detected` log (FR-011); the HTTP response never distinguishes replay from other failures.

## AuthService

Orchestrates use cases; single source of the generic-failure bodies.

```ts
class AuthService {
  register(input: RegisterDto): Promise<AuthTokens & { user: PublicUser }>;   // forces role PATIENT via UsersService.provisionAccount; P2002 ⇒ AccountExistsError
  login(email: string, password: string): Promise<AuthTokens & { user: PublicUser }>;
    // canonicalize email → lookup → ALWAYS one bcrypt compare (real hash or DUMMY_BCRYPT_HASH) →
    // status check → identical InvalidCredentialsError for unknown-email / wrong-password / suspended;
    // per-cause reason logged server-side only
  renew(rawRenewalToken: string): Promise<AuthTokens>;                        // verify → digest lookup → rotate-or-replay → new pair signed with same lineage sid
  me(userIdFromClaims: string): Promise<PublicUser>;                          // DB identity resolution for GET /auth/me
}

type AuthTokens = { accessToken: string; renewalToken: string };
type PublicUser = { id: string; email: string; role: Role };
```

## JwtAuthGuard (src/common/guards)

Globally registered `APP_GUARD`. Routes decorated `@Public()` bypass. On missing/invalid/expired/tampered Bearer access credential throws `UnauthorizedException` carrying `{ error: 'AUTHENTICATION_ERROR', messageKey: 'auth.access_invalid' }`; the global filter renders the localized envelope. Verified claims are attached to `request.authContext = { userId, role, sessionId }`.

## Domain errors (src/modules/auth/errors.ts)

| Error | i18n key | Mapped HTTP |
|-------|----------|-------------|
| `AccountExistsError` | `users.email_taken` (reuse) | 409 CONFLICT |
| `InvalidCredentialsError` | `auth.invalid_credentials` | 401 AUTHENTICATION_ERROR |
| `InvalidRenewalError` | `auth.renewal_invalid` | 401 AUTHENTICATION_ERROR |
| `InvalidAccessTokenError` | `auth.access_invalid` | 401 AUTHENTICATION_ERROR |

Configuration errors (missing/short secrets) surface at startup via the existing env-validation aggregate report — never at request time.
