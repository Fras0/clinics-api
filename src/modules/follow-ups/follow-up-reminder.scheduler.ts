import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { FollowUpReminderService } from './follow-up-reminder.service';

@Injectable()
export class FollowUpReminderScheduler {
  constructor(private readonly reminders: FollowUpReminderService) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async scanDueReminders(): Promise<void> {
    await this.reminders.emitDueReminders(new Date());
  }
}
