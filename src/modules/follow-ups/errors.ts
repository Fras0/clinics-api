import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class FollowUpsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class FollowUpNotFoundError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Follow-up not found');
  }
}

export class FollowUpRecordNotFoundError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.record_not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Medical record not found');
  }
}

export class FollowUpAlreadyOpenError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.already_open';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This visit already has an open follow-up');
  }
}

export class FollowUpInvalidTransitionError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.invalid_transition';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This follow-up cannot move to the requested state');
  }
}

export class FollowUpAppointmentPatientMismatchError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.appointment_patient_mismatch';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('Appointment belongs to a different patient');
  }
}

export class FollowUpAppointmentAlreadyLinkedError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.appointment_already_linked';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('That appointment already satisfies another follow-up');
  }
}

export class FollowUpSubstitutionReasonRequiredError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.substitution_reason_required';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('A reason is required when substituting a different doctor');
  }
}

export class FollowUpPatientSubstitutionForbiddenError extends FollowUpsDomainError {
  readonly i18nKey = 'followUps.patient_substitution_forbidden';
  readonly httpStatus = 403;
  readonly errorCategory = 'FORBIDDEN' as const;

  constructor() {
    super('Patients may not substitute a different doctor');
  }
}
