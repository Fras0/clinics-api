import { Module } from '@nestjs/common';

import { ClinicalAuditModule } from '../../common/audit/clinical-audit.module';
import { ClinicsModule } from '../clinics/clinics.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { LateEntryController } from './late-entry.controller';
import { LateEntryService } from './late-entry.service';
import { MedicalHistoryController } from './medical-history.controller';
import { MedicalHistoryService } from './medical-history.service';
import { MedicalRecordRevisionsService } from './medical-record-revisions.service';
import { MedicalRecordsController } from './medical-records.controller';
import { MedicalRecordsService } from './medical-records.service';

@Module({
  imports: [ClinicsModule, ClinicalAuditModule, DashboardsModule],
  controllers: [MedicalRecordsController, MedicalHistoryController, LateEntryController],
  providers: [
    MedicalRecordsService,
    MedicalHistoryService,
    MedicalRecordRevisionsService,
    LateEntryService,
  ],
  exports: [MedicalRecordsService],
})
export class MedicalRecordsModule {}
