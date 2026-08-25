# Contract: Internal Services

Feature: `004-rbac-token-revocation` | Date: 2026-08-25

Extension seams for 004, following the port/interface style of
`specs/003-jwt-authentication/contracts/internal-services.md`. Signatures are normative;
unit specs stub exactly these shapes.

## RevocationRegistryService (`src/modules/auth/revocation-registry.service.ts`)

Ephemeral blocklist port over Redis (data-model.md §2). Constructor-injected via the
existing `CacheService`; no direct `ioredis` coupling in tests.

```ts
export interface RevocationStore {
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  get(key: string): Promise<string | null>;
}

@Injectable()
export class RevocationRegistryService {
  constructor(@Inject(CACHE_STORE) private readonly store: RevocationStore) {}

  /** Blocklist one access credential until its natural expiry. ttlSeconds > 0 enforced. */
  revoke(credentialId: string, sessionId: string, ttlSeconds: number): Promise<void>;

  /** True iff a live revocation entry exists for this credential. */
  isRevoked(credentialId: string): Promise<boolean>;

  /** Maps store unavailability to the typed failure consumed by JwtAuthGuard (fail-closed). */
  // throws RevocationCheckUnavailableError (extends Error)
}
```

Rules:
- Key layout `auth:revoked:{credentialId}`; value = `sessionId`.
- `ttlSeconds = floor(exp − now)`, clamped to `[1, …]`; caller passes verified-claim values,
  registry owns the clamp.
- ANY store failure ⇒ `RevocationCheckUnavailableError` — never a silent `false`.

## RolesGuard (`src/common/guards/roles.guard.ts`)

```ts
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  /** MUST run after JwtAuthGuard (APP_GUARD registration order). */
  canActivate(context: ExecutionContext): boolean;   // sync; throws ForbiddenAccessError
}
```

Rules:
- Reads `Role[]` metadata (`ROLES_KEY`) handler-first, class-second.
- Metadata absent or empty array ⇒ allow (FR-002 default-open to authenticated users).
- Caller role (from populated `AuthContext`) not in declared roles ⇒ `ForbiddenAccessError`
  and ZERO side effects (no handler invocation).
- Never inspects raw headers/tokens — authentication already happened.

## Errors (`src/modules/auth/errors.ts`, additions)

```ts
export class ForbiddenAccessError extends Error {
  readonly i18nKey: 'auth.forbidden';       // rendered by global filter as 403 FORBIDDEN
  readonly httpStatus: 403;
  readonly errorCategory: 'FORBIDDEN';
}
export class RevocationCheckUnavailableError extends Error { /* internal-only signal */ }
```

## AuthContext (`src/common/guards/jwt-auth.guard.ts`, extended)

```ts
export interface AuthContext {
  userId: string;      // sub
  role: Role;          // validated enum member
  sessionId: string;   // sid
  jti: string;         // NEW — credential identifier (revocation key identity)
  exp: number;         // NEW — epoch seconds; TTL source for sign-out
}
```

JwtAuthGuard canActivate becomes async:
`verify → isRevoked(jti)? unauthorized : populate authContext`.
Store-unavailable ⇒ unauthorized + `event=auth_denied reason=revocation_check_unavailable`.

## Roles decorator (`src/common/decorators/roles.decorator.ts`)

```ts
export const ROLES_KEY = 'roles';
export const Roles =
  (...roles: Role[]): MethodDecorator & ClassDecorator =>
  ((target: object | Function, key?: symbol | string, descriptor?) => {
    for (const role of roles) assertDefinedRole(role);   // FR-008: throws at decoration time
    return SetMetadata(ROLES_KEY, roles)(target, key, descriptor);
  }) as MethodDecorator & ClassDecorator;

/** Validates membership in the Prisma Role enum set; throws RoleMetadataError otherwise. */
function assertDefinedRole(role: Role): void;
```

## Wiring (`app.module.ts`)

```ts
providers: [
  { provide: APP_GUARD, useClass: JwtAuthGuard },   // first: authenticate + revocation check
  { provide: APP_GUARD, useClass: RolesGuard },     // second: authorize (documented order)
]
```

`AuthModule` exports `RevocationRegistryService` so the globally-instanced guard can
inject it (same pattern as `TokenService`).
