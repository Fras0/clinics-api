import { Inject, Injectable, Logger } from '@nestjs/common';
import { FollowUpNotificationType, FollowUpStatus, Prisma } from '@prisma/client';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { localCalendarDate } from '../../common/time/clinic-time';
import { PrismaService } from '../prisma/prisma.service';
import { FollowUpNotificationsService } from './follow-up-notifications.service';
import { isDueForReminder } from './follow-up-schedule';

function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class FollowUpReminderService {
  private readonly logger = new Logger(FollowUpReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: FollowUpNotificationsService,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  /**
   * Emit DUE_REMINDER notifications for every PENDING follow-up whose lead time
   * has arrived (FR-031a). At-most-once is enforced by the partial unique index.
   */
  async emitDueReminders(now: Date): Promise<number> {
    const pending = await this.prisma.followUp.findMany({
      where: { status: FollowUpStatus.PENDING, tenant: { status: 'ACTIVE' } },
      select: {
        id: true,
        recommendedDate: true,
        clinic: { select: { timezone: true } },
      },
    });

    let emitted = 0;
    for (const row of pending) {
      if (
        !isDueForReminder(
          localCalendarDate(row.recommendedDate, row.clinic.timezone),
          now,
          this.config.followUpReminderLeadDays,
        )
      ) {
        continue;
      }

      try {
        await this.prisma.runInTransaction(async (tx) => {
          await this.notifications.record(tx, {
            followUpId: row.id,
            type: FollowUpNotificationType.DUE_REMINDER,
          });
        });
        emitted += 1;
      } catch (error) {
        if (isUniqueViolation(error)) {
          continue;
        }
        this.logger.warn(`Failed to emit due reminder for follow-up ${row.id}: ${String(error)}`);
      }
    }

    return emitted;
  }
}
