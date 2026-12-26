import { Module } from '@nestjs/common';

import { AdminAnalyticsCache } from './admin-analytics-cache';
import { AdminAnalyticsController } from './admin-analytics.controller';
import { AdminAnalyticsService } from './admin-analytics.service';
import { DoctorDayCache } from './doctor-day-cache';
import { DoctorDayController } from './doctor-day.controller';
import { DoctorDayService } from './doctor-day.service';

@Module({
  controllers: [DoctorDayController, AdminAnalyticsController],
  providers: [DoctorDayService, DoctorDayCache, AdminAnalyticsService, AdminAnalyticsCache],
  exports: [DoctorDayCache],
})
export class DashboardsModule {}
