import { Global, Module } from '@nestjs/common';

import { ClinicalAuditContext } from './clinical-audit-context';
import { ClinicalAuditInterceptor } from './clinical-audit.interceptor';
import { ClinicalAuditService } from './clinical-audit.service';

@Global()
@Module({
  providers: [ClinicalAuditService, ClinicalAuditContext, ClinicalAuditInterceptor],
  exports: [ClinicalAuditService, ClinicalAuditContext, ClinicalAuditInterceptor],
})
export class ClinicalAuditModule {}
