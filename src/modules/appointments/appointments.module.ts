import { Module } from '@nestjs/common';

import { ClinicsModule } from '../clinics/clinics.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { FollowUpsModule } from '../follow-ups/follow-ups.module';
import { AppointmentHistoryService } from './appointment-history.service';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { BookingLockService } from './booking-lock.service';

@Module({
  imports: [ClinicsModule, FollowUpsModule, DashboardsModule],
  controllers: [AppointmentsController],
  providers: [AppointmentsService, BookingLockService, AppointmentHistoryService],
  exports: [AppointmentsService, AppointmentHistoryService],
})
export class AppointmentsModule {}
