import { Module } from '@nestjs/common';

import { ClinicsModule } from '../clinics/clinics.module';
import { SchedulesController } from './schedules.controller';
import { SchedulesService } from './schedules.service';
import { SlotsController } from './slots.controller';
import { SlotsService } from './slots.service';

@Module({
  imports: [ClinicsModule],
  controllers: [SchedulesController, SlotsController],
  providers: [SchedulesService, SlotsService],
  exports: [SchedulesService, SlotsService],
})
export class SchedulingModule {}
