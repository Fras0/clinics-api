import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class DiagnosticDiagramsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class DiagramNotFoundError extends DiagnosticDiagramsDomainError {
  readonly i18nKey = 'diagrams.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Diagnostic diagram not found');
  }
}

export class DiagramInvalidDatasetError extends DiagnosticDiagramsDomainError {
  readonly i18nKey = 'diagrams.invalid_dataset';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The chart data is not valid');
  }
}

export class DiagramBandNotAllowedError extends DiagnosticDiagramsDomainError {
  readonly i18nKey = 'diagrams.band_not_allowed';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('A reference band is only allowed on a line chart');
  }
}
