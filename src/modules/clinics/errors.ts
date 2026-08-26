import type { ErrorCategory } from '../../common/filters/http-exception.filter';

/**
 * Typed domain errors for the clinics module (constitution I/V).
 * Carries the i18n message key resolved per request locale by the global filter.
 */
export abstract class ClinicsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ClinicNotFoundError extends ClinicsDomainError {
  readonly i18nKey = 'clinics.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Clinic not found');
  }
}

export class ClinicNameTakenError extends ClinicsDomainError {
  readonly i18nKey = 'clinics.name_taken';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('A clinic with this name already exists');
  }
}

export class UserNotReceptionistError extends ClinicsDomainError {
  readonly i18nKey = 'clinics.user_not_receptionist';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('Clinic assignments can only be granted to receptionists');
  }
}

/** Missing user when assigning clinics (contracts/clinics-scheduling-http-api.md). */
export class UserNotFoundError extends ClinicsDomainError {
  readonly i18nKey = 'users.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('User not found');
  }
}
