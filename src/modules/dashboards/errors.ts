import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class DashboardsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class RangeInvertedError extends DashboardsDomainError {
  readonly i18nKey = 'dashboards.range_inverted';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The end date is before the start date');
  }
}

export class RangeTooLongError extends DashboardsDomainError {
  readonly i18nKey = 'dashboards.range_too_long';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The date range is longer than 366 days');
  }
}

export class ClinicNotFoundError extends DashboardsDomainError {
  readonly i18nKey = 'dashboards.clinic_not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Clinic not found');
  }
}
