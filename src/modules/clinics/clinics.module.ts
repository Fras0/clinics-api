import { Module } from '@nestjs/common';

import { ClinicsController } from './clinics.controller';
import { ClinicsService } from './clinics.service';
import { ReceptionistAssignmentsController } from './receptionist-assignments.controller';
import { ReceptionistAssignmentsService } from './receptionist-assignments.service';

@Module({
  controllers: [ClinicsController, ReceptionistAssignmentsController],
  providers: [ClinicsService, ReceptionistAssignmentsService],
  exports: [ClinicsService, ReceptionistAssignmentsService],
})
export class ClinicsModule {}
