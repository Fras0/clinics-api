import { Module } from '@nestjs/common';

import { TreatmentPackagesController } from './treatment-packages.controller';
import { TreatmentPackagesService } from './treatment-packages.service';

@Module({
  controllers: [TreatmentPackagesController],
  providers: [TreatmentPackagesService],
  exports: [TreatmentPackagesService],
})
export class TreatmentPackagesModule {}
