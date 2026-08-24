export abstract class UsersDomainError extends Error {
  abstract readonly i18nKey: string;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class EmailTakenError extends UsersDomainError {
  readonly i18nKey = 'users.email_taken';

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

  constructor() {
    super('Account is suspended and cannot be used');
  }
}
