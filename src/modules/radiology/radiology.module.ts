import { Module } from '@nestjs/common';

import { ClinicalAuditModule } from '../../common/audit/clinical-audit.module';
import { StorageModule } from '../storage/storage.module';
import { RadiologyController, RadiologyListController } from './radiology.controller';
import { RadiologyService } from './radiology.service';

@Module({
  imports: [StorageModule, ClinicalAuditModule],
  controllers: [RadiologyController, RadiologyListController],
  providers: [RadiologyService],
})
export class RadiologyModule {}
