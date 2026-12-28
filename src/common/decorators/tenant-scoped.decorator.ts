import { HttpStatus, SetMetadata } from '@nestjs/common';

import type { ErrorCategory } from '../filters/http-exception.filter';

/** Metadata marker indicating a route or controller requires an active tenant context. */
export const TENANT_SCOPED_KEY = 'tenantScoped';

/**
 * Thrown when a tenantless caller (e.g. `SUPER_ADMIN`) invokes a tenant-scoped
 * operation. Mapped by `HttpExceptionFilter` to 403 `auth.tenant_context_required`.
 */
export class TenantContextRequiredError extends Error {
  readonly i18nKey = 'auth.tenant_context_required';
  readonly httpStatus = HttpStatus.FORBIDDEN;
  readonly errorCategory: ErrorCategory = 'FORBIDDEN';

  constructor() {
    super('This operation requires a practice tenant context');
    this.name = TenantContextRequiredError.name;
  }
}

/** Marks a controller or handler as requiring a non-null `auth.tenantId`. */
export const TenantScoped = (): MethodDecorator & ClassDecorator =>
  SetMetadata(TENANT_SCOPED_KEY, true);

/**
 * Extracts a guaranteed non-null `tenantId` from the authenticated caller context.
 * Rejects tenantless `SUPER_ADMIN` callers with 403 `auth.tenant_context_required`.
 */
export function requireTenantId(auth: { readonly tenantId?: string | null }): string {
  if (typeof auth.tenantId !== 'string' || auth.tenantId.length === 0) {
    throw new TenantContextRequiredError();
  }
  return auth.tenantId;
}
