import { HttpStatus } from '@nestjs/common';

import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class TherapyCategoriesDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class TherapyCategoryNotFoundError extends TherapyCategoriesDomainError {
  readonly i18nKey = 'therapy_category.not_found';
  readonly httpStatus = HttpStatus.NOT_FOUND;
  readonly errorCategory: ErrorCategory = 'NOT_FOUND';

  constructor(id: string) {
    super(`Therapy category not found: ${id}`);
  }
}

export class TherapyCategoryNameTakenError extends TherapyCategoriesDomainError {
  readonly i18nKey = 'therapy_category.name_taken';
  readonly httpStatus = HttpStatus.CONFLICT;
  readonly errorCategory: ErrorCategory = 'CONFLICT';

  constructor(name: string) {
    super(`Therapy category name already taken: ${name}`);
  }
}
