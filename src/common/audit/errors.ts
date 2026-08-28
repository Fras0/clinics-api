import type { ErrorCategory } from '../filters/http-exception.filter';

export abstract class ClinicalAuditDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Fail-closed when the audit store cannot record an access attempt (Decision 5). */
export class ClinicalAuditUnavailableError extends ClinicalAuditDomainError {
  readonly i18nKey = 'clinicalAudit.unavailable';
  readonly httpStatus = 503;
  readonly errorCategory = 'SERVICE_UNAVAILABLE' as const;

  constructor() {
    super('Clinical access auditing is temporarily unavailable');
  }
}
