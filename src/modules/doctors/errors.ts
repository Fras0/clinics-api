import { HttpStatus } from '@nestjs/common';

import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class DoctorsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class DoctorNotFoundError extends DoctorsDomainError {
  readonly i18nKey = 'doctor.not_found';
  readonly httpStatus = HttpStatus.NOT_FOUND;
  readonly errorCategory: ErrorCategory = 'NOT_FOUND';

  constructor(doctorId: string) {
    super(`Doctor profile not found: ${doctorId}`);
  }
}

export class DoctorUpdateForbiddenError extends DoctorsDomainError {
  readonly i18nKey = 'doctor.update_forbidden';
  readonly httpStatus = HttpStatus.FORBIDDEN;
  readonly errorCategory: ErrorCategory = 'FORBIDDEN';

  constructor() {
    super('You are not permitted to modify the requested doctor profile fields');
  }
}

export class DoctorHasFutureAppointmentsError extends DoctorsDomainError {
  readonly i18nKey = 'doctor.has_future_appointments';
  readonly httpStatus = HttpStatus.CONFLICT;
  readonly errorCategory: ErrorCategory = 'CONFLICT';

  constructor(doctorId: string) {
    super(`Doctor ${doctorId} cannot be deactivated while future active appointments exist`);
  }
}
