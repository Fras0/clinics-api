import { Module } from '@nestjs/common';

import { ClinicalAuditQueryController } from './clinical-audit-query.controller';
import { ClinicalAuditQueryService } from './clinical-audit-query.service';
import { ClinicalAuditRetentionScheduler } from './clinical-audit-retention.scheduler';

@Module({
  controllers: [ClinicalAuditQueryController],
  providers: [ClinicalAuditQueryService, ClinicalAuditRetentionScheduler],
  exports: [ClinicalAuditRetentionScheduler],
})
export class AuditModule {}
