import { HttpStatus } from '@nestjs/common';

import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class TenantsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class TenantNotFoundError extends TenantsDomainError {
  readonly i18nKey = 'tenant.not_found';
  readonly httpStatus = HttpStatus.NOT_FOUND;
  readonly errorCategory: ErrorCategory = 'NOT_FOUND';

  constructor(identifier: string) {
    super(`Tenant not found: ${identifier}`);
  }
}

export class TenantSlugTakenError extends TenantsDomainError {
  readonly i18nKey = 'tenant.slug_taken';
  readonly httpStatus = HttpStatus.CONFLICT;
  readonly errorCategory: ErrorCategory = 'CONFLICT';

  constructor(slug: string) {
    super(`Tenant slug already taken: ${slug}`);
  }
}

export class TenantSuspendedError extends TenantsDomainError {
  readonly i18nKey = 'tenant.suspended';
  readonly httpStatus = HttpStatus.UNAUTHORIZED;
  readonly errorCategory: ErrorCategory = 'AUTHENTICATION_ERROR';

  constructor(slug: string) {
    super(`Tenant is suspended: ${slug}`);
  }
}
