import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Scope,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, catchError, concatMap, from, throwError } from 'rxjs';

import { requireTenantId } from '../decorators/tenant-scoped.decorator';
import type { AuthContext } from '../guards/jwt-auth.guard';
import {
  CLINICAL_AUDIT_RESOURCE_KEY,
  type ClinicalAuditResource,
} from './clinical-audit.decorator';
import { ClinicalAuditContext } from './clinical-audit-context';
import { ClinicalAuditService } from './clinical-audit.service';

interface AuditRequest {
  authContext?: AuthContext;
  params?: Record<string, string | undefined>;
}

@Injectable({ scope: Scope.REQUEST })
export class ClinicalAuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: ClinicalAuditService,
    private readonly auditContext: ClinicalAuditContext,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const resource = this.reflector.getAllAndOverride<ClinicalAuditResource | undefined>(
      CLINICAL_AUDIT_RESOURCE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (resource === undefined) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<AuditRequest>();
    const auth = request.authContext;
    if (!auth) {
      return next.handle();
    }

    const routePatientId = request.params?.['patientId'];
    const routeRecordId = request.params?.['recordId'];

    return next.handle().pipe(
      concatMap((value) =>
        from(
          this.writeEntry(auth, resource, routePatientId, routeRecordId, 'GRANTED').then(
            () => value,
          ),
        ),
      ),
      catchError((error: unknown) =>
        from(this.writeEntry(auth, resource, routePatientId, routeRecordId, 'REFUSED')).pipe(
          concatMap(() => throwError(() => error)),
        ),
      ),
    );
  }

  private async writeEntry(
    auth: AuthContext,
    resource: ClinicalAuditResource,
    routePatientId: string | undefined,
    routeRecordId: string | undefined,
    outcome: 'GRANTED' | 'REFUSED',
  ): Promise<void> {
    const subjectPatientId = this.auditContext.subjectPatientId() ?? routePatientId ?? null;

    if (
      outcome === 'GRANTED' &&
      auth.role === 'PATIENT' &&
      subjectPatientId !== null &&
      auth.userId === subjectPatientId
    ) {
      return;
    }

    const tenantId = requireTenantId(auth);

    await this.audit.record({
      tenantId,
      requesterId: auth.userId,
      requesterRole: auth.role,
      subjectPatientId,
      resource,
      resourceId: routeRecordId ?? null,
      outcome,
    });
  }
}
