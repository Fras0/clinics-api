import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class PrescriptionsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class PrescriptionNotFoundError extends PrescriptionsDomainError {
  readonly i18nKey = 'prescriptions.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Prescription not found');
  }
}

export class PrescriptionRecordNotFoundError extends PrescriptionsDomainError {
  readonly i18nKey = 'prescriptions.record_not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Medical record not found');
  }
}

export class PrescriptionAlreadyCancelledError extends PrescriptionsDomainError {
  readonly i18nKey = 'prescriptions.already_cancelled';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('Prescription is already cancelled');
  }
}
