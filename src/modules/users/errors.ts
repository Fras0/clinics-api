import { HttpStatus } from '@nestjs/common';

import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class UsersDomainError extends Error {
  abstract readonly i18nKey: string;
  readonly httpStatus: number = HttpStatus.BAD_REQUEST;
  readonly errorCategory: ErrorCategory = 'VALIDATION_ERROR';

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class EmailTakenError extends UsersDomainError {
  readonly i18nKey = 'users.email_taken';
  override readonly httpStatus = HttpStatus.CONFLICT;
  override readonly errorCategory: ErrorCategory = 'CONFLICT';

  constructor(email: string) {
    super(`Email already in use: ${email}`);
  }
}

export class RoleInvalidError extends UsersDomainError {
  readonly i18nKey = 'users.role_invalid';

  constructor(role: unknown) {
    super(`Unsupported role: ${String(role)}`);
  }
}

export class PasswordPolicyError extends UsersDomainError {
  readonly i18nKey = 'users.password_too_short';

  constructor() {
    super('Password must be at least 8 characters long');
  }
}

export class ProfileInvalidError extends UsersDomainError {
  readonly i18nKey = 'users.profile_invalid';

  constructor(role: string) {
    super(`Incomplete profile details for role: ${role}`);
  }
}

export class AccountSuspendedError extends UsersDomainError {
  readonly i18nKey = 'users.account_suspended';
  override readonly httpStatus = HttpStatus.UNAUTHORIZED;
  override readonly errorCategory: ErrorCategory = 'AUTHENTICATION_ERROR';

  constructor() {
    super('Account is suspended and cannot be used');
  }
}

export class UserNotFoundError extends UsersDomainError {
  readonly i18nKey = 'user.not_found';
  override readonly httpStatus = HttpStatus.NOT_FOUND;
  override readonly errorCategory: ErrorCategory = 'NOT_FOUND';

  constructor(userId: string) {
    super(`User not found: ${userId}`);
  }
}

export class CannotSuspendSelfError extends UsersDomainError {
  readonly i18nKey = 'users.cannot_suspend_self';

  constructor() {
    super('You cannot suspend your own account');
  }
}

export class ProvisionRoleForbiddenError extends UsersDomainError {
  readonly i18nKey = 'users.provision_role_forbidden';

  constructor(role: string) {
    super(`Staff provisioning does not support role: ${role}`);
  }
}
