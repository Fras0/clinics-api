import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { JsonLogger } from '../../common/logging/json-logger';
import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { DistributedLockService } from '../redis/distributed-lock.service';
import { PrismaService } from '../prisma/prisma.service';

const RETENTION_LOCK = 'job:clinical-audit-retention';
const RETENTION_LOCK_TTL_MS = 600_000;

@Injectable()
export class ClinicalAuditRetentionScheduler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly logger: JsonLogger,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async scheduledRetention(): Promise<void> {
    let holderToken: string | undefined;
    try {
      const acquired = await this.locks.acquire(RETENTION_LOCK, { ttlMs: RETENTION_LOCK_TTL_MS });
      if (!acquired.acquired || acquired.holderToken === undefined) {
        this.logger.writeEvent('info', 'job_skipped', { job: RETENTION_LOCK });
        return;
      }
      holderToken = acquired.holderToken;
    } catch {
      this.logger.writeEvent('warn', 'job_lock_unavailable', { job: RETENTION_LOCK });
      return;
    }

    try {
      await this.runRetention(new Date());
    } finally {
      if (holderToken !== undefined) {
        try {
          await this.locks.release(RETENTION_LOCK, holderToken);
        } catch {
          // TTL expiry remains the crash safety net.
        }
      }
    }
  }

  async runRetention(now: Date): Promise<number> {
    const cutoff = new Date(now);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - this.config.clinicalAuditRetentionYears);
    const deleted = await this.prisma.clinicalAccessAudit.deleteMany({
      where: { occurredAt: { lt: cutoff } },
    });
    return deleted.count;
  }
}
