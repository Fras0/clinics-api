import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { JsonLogger } from '../../common/logging/json-logger';
import { DistributedLockService } from '../redis/distributed-lock.service';
import { FollowUpReminderService } from './follow-up-reminder.service';

const REMINDER_LOCK = 'job:follow-up-reminders';
const REMINDER_LOCK_TTL_MS = 240_000;

@Injectable()
export class FollowUpReminderScheduler {
  constructor(
    private readonly reminders: FollowUpReminderService,
    private readonly locks: DistributedLockService,
    private readonly logger: JsonLogger,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async scanDueReminders(): Promise<void> {
    let holderToken: string | undefined;
    try {
      const acquired = await this.locks.acquire(REMINDER_LOCK, { ttlMs: REMINDER_LOCK_TTL_MS });
      if (!acquired.acquired || acquired.holderToken === undefined) {
        this.logger.writeEvent('info', 'job_skipped', { job: REMINDER_LOCK });
        return;
      }
      holderToken = acquired.holderToken;
    } catch {
      this.logger.writeEvent('warn', 'job_lock_unavailable', { job: REMINDER_LOCK });
      return;
    }

    try {
      await this.reminders.emitDueReminders(new Date());
    } finally {
      if (holderToken !== undefined) {
        try {
          await this.locks.release(REMINDER_LOCK, holderToken);
        } catch {
          // TTL expiry remains the crash safety net.
        }
      }
    }
  }
}
