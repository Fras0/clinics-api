import { Injectable } from '@nestjs/common';
import { FollowUpNotificationType, type Prisma } from '@prisma/client';

@Injectable()
export class FollowUpNotificationsService {
  /** Append-only outbox write (FR-031c). Requires a transaction client. */
  async record(
    tx: Prisma.TransactionClient,
    entry: { followUpId: string; type: FollowUpNotificationType },
  ): Promise<void> {
    await tx.followUpNotification.create({
      data: {
        followUpId: entry.followUpId,
        type: entry.type,
      },
    });
  }
}
