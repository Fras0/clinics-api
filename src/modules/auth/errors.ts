export type AuthErrorCategory =
  | 'AUTHENTICATION_ERROR'
  | 'CONFLICT'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR';

/**
 * Typed domain error (constitution I/V): carries the i18n message key resolved
 * per request locale by the global filter, plus its HTTP mapping.
 */
export abstract class AuthDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: AuthErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class TokenInvalidError extends AuthDomainError {
  readonly i18nKey = 'auth.access_invalid';
  readonly httpStatus = 401;
  readonly errorCategory = 'AUTHENTICATION_ERROR' as const;

  constructor(reason = 'credential verification failed') {
    super(reason);
  }
}

export class AccountExistsError extends AuthDomainError {
  readonly i18nKey = 'users.email_taken';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('An account with this email address already exists');
  }
}

export class InvalidCredentialsError extends AuthDomainError {
  readonly i18nKey = 'auth.invalid_credentials';
  readonly httpStatus = 401;
  readonly errorCategory = 'AUTHENTICATION_ERROR' as const;

  constructor() {
    super('Invalid email or password');
  }
}

export class InvalidRenewalError extends AuthDomainError {
  readonly i18nKey = 'auth.renewal_invalid';
  readonly httpStatus = 401;
  readonly errorCategory = 'AUTHENTICATION_ERROR' as const;

  constructor() {
    super('Your session could not be renewed. Please sign in again');
  }
}

export class InvalidAccessTokenError extends AuthDomainError {
  readonly i18nKey = 'auth.access_invalid';
  readonly httpStatus = 401;
  readonly errorCategory = 'AUTHENTICATION_ERROR' as const;

  constructor() {
    super('Your session is invalid or has expired. Please sign in again');
  }
}

/**
 * Distinct authorization failure (FR-009): authenticated but role not among
 * the declared `@Roles(...)`. Rendered by the global filter as a localized 403
 * FORBIDDEN envelope that never discloses which roles were required (FR-010).
 */
export class ForbiddenAccessError extends AuthDomainError {
  readonly i18nKey = 'auth.forbidden';
  readonly httpStatus = 403;
  readonly errorCategory = 'FORBIDDEN' as const;

  constructor() {
    super('You do not have permission to perform this action');
  }
}

export class CurrentPasswordInvalidError extends AuthDomainError {
  readonly i18nKey = 'auth.current_password_invalid';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The current password is incorrect');
  }
}

export class ResetTokenInvalidError extends AuthDomainError {
  readonly i18nKey = 'auth.reset_token_invalid';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The password reset token is invalid or has expired');
  }
}

export class CannotResetSelfError extends AuthDomainError {
  readonly i18nKey = 'auth.cannot_reset_self';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('You cannot issue a password reset token for your own account');
  }
}

export class ProfileFieldForbiddenError extends AuthDomainError {
  readonly i18nKey = 'auth.profile_field_forbidden';
  readonly httpStatus = 403;
  readonly errorCategory = 'FORBIDDEN' as const;

  constructor() {
    super('You are not permitted to update one or more of the submitted profile fields');
  }
}

/**
 * Internal-only signal (contracts/internal-services.md): the revocation lookup
 * could not be completed. `JwtAuthGuard` converts this into the SAME generic
 * localized 401 as every other denial — fail-closed, never degrade to allow.
 */
export class RevocationCheckUnavailableError extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown,
  ) {
    super(`Revocation check unavailable: ${message}`);
    this.name = 'RevocationCheckUnavailableError';
  }
}
