export type AuthErrorCategory = 'AUTHENTICATION_ERROR' | 'CONFLICT';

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
