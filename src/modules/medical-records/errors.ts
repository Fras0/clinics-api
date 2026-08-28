import type { ErrorCategory } from '../../common/filters/http-exception.filter';

/**
 * Typed domain errors for the medical-records module (constitution I/V).
 */
export abstract class MedicalRecordsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class MedicalRecordNotFoundError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Medical record not found');
  }
}

export class MedicalRecordAppointmentNotFoundError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.appointment_not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Appointment not found');
  }
}

export class VisitNotRecordableError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.visit_not_recordable';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This visit cannot be recorded');
  }
}

export class MedicalRecordAlreadyRecordedError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.already_recorded';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('A clinical record already exists for this visit');
  }
}

export class CreationDeadlinePassedError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.creation_deadline_passed';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('The deadline for creating this record has passed');
  }
}

export class AmendmentWindowClosedError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.amendment_window_closed';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('The amendment window has closed; append an addendum instead');
  }
}

export class LateEntryGrantExistsError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.late_entry_grant_exists';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('A late-entry authorization already exists for this visit');
  }
}

export class LateEntryNotRequiredError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.late_entry_not_required';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('A late-entry authorization is not required while still within the deadline');
  }
}

export class MedicalHistoryNotFoundError extends MedicalRecordsDomainError {
  readonly i18nKey = 'medicalRecords.history_not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Medical history not found');
  }
}
