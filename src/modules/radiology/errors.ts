import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class RadiologyDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class RadiologyNotFoundError extends RadiologyDomainError {
  readonly i18nKey = 'radiology.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Radiology record not found');
  }
}

export class RadiologyWrongFileError extends RadiologyDomainError {
  readonly i18nKey = 'radiology.wrong_file';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This file cannot be attached to the patient');
  }
}

export class RadiologyAlreadyAttachedError extends RadiologyDomainError {
  readonly i18nKey = 'radiology.already_attached';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This file is already attached to a radiology record');
  }
}
