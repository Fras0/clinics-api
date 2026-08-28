import { Module } from '@nestjs/common';

import { ClinicalAuditModule } from '../../common/audit/clinical-audit.module';
import { ClinicsModule } from '../clinics/clinics.module';
import { PrescriptionsController } from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';

@Module({
  imports: [ClinicsModule, ClinicalAuditModule],
  controllers: [PrescriptionsController],
  providers: [PrescriptionsService],
  exports: [PrescriptionsService],
})
export class PrescriptionsModule {}
