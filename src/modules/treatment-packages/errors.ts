import { HttpStatus } from '@nestjs/common';

import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class TreatmentPackagesDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class TreatmentPackageNotFoundError extends TreatmentPackagesDomainError {
  readonly i18nKey = 'treatment_package.not_found';
  readonly httpStatus = HttpStatus.NOT_FOUND;
  readonly errorCategory: ErrorCategory = 'NOT_FOUND';

  constructor(id: string) {
    super(`Treatment package not found: ${id}`);
  }
}

export class TreatmentPackageTitleTakenError extends TreatmentPackagesDomainError {
  readonly i18nKey = 'treatment_package.title_taken';
  readonly httpStatus = HttpStatus.CONFLICT;
  readonly errorCategory: ErrorCategory = 'CONFLICT';

  constructor(title: string) {
    super(`Treatment package title already taken: ${title}`);
  }
}
