import { Module } from '@nestjs/common';

import { ClinicalAuditModule } from '../../common/audit/clinical-audit.module';
import { ClinicsModule } from '../clinics/clinics.module';
import { FollowUpLinkService } from './follow-up-link.service';
import { FollowUpNotificationsService } from './follow-up-notifications.service';
import { FollowUpReminderScheduler } from './follow-up-reminder.scheduler';
import { FollowUpReminderService } from './follow-up-reminder.service';
import { FollowUpsController } from './follow-ups.controller';
import { FollowUpsService } from './follow-ups.service';

@Module({
  imports: [ClinicsModule, ClinicalAuditModule],
  controllers: [FollowUpsController],
  providers: [
    FollowUpsService,
    FollowUpLinkService,
    FollowUpNotificationsService,
    FollowUpReminderService,
    FollowUpReminderScheduler,
  ],
  exports: [FollowUpLinkService],
})
export class FollowUpsModule {}
