import { Inject, Injectable } from '@nestjs/common';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export type ComponentStatus = 'up' | 'down';
export type OverallStatus = 'healthy' | 'degraded' | 'unhealthy';

export interface HealthReport {
  status: OverallStatus;
  components: {
    database: ComponentStatus;
    cacheLockStore: ComponentStatus;
  };
}

/** Three-state mapping per contracts/health.md. */
export function deriveOverallStatus(
  database: ComponentStatus,
  cacheLockStore: ComponentStatus,
): OverallStatus {
  if (database === 'down') {
    return 'unhealthy';
  }
  return cacheLockStore === 'up' ? 'healthy' : 'degraded';
}

/**
 * Concurrent, bounded-timeout dependency probes (R-008):
 * - database: critical — Prisma `SELECT 1`
 * - cacheLockStore: non-critical — Redis `PING`
 * A timed-out probe counts as `down`; the endpoint never hangs (default 2 s,
 * env-overridable via HEALTH_PROBE_TIMEOUT_MS).
 */
@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  getLiveReport(): { status: 'ok' } {
    return { status: 'ok' };
  }

  async getReadyReport(): Promise<{
    status: 'ready' | 'not_ready';
    components: { database: ComponentStatus; cacheLockStore: ComponentStatus };
  }> {
    const report = await this.getHealthReport();
    const ready = report.components.database === 'up' && report.components.cacheLockStore === 'up';
    return {
      status: ready ? 'ready' : 'not_ready',
      components: report.components,
    };
  }

  async getHealthReport(): Promise<HealthReport> {
    const [database, cacheLockStore] = await Promise.all([
      this.withTimeout(this.probeDatabase()),
      this.withTimeout(this.probeCacheLockStore()),
    ]);
    return {
      status: deriveOverallStatus(database, cacheLockStore),
      components: { database, cacheLockStore },
    };
  }

  private async withTimeout(probe: Promise<ComponentStatus>): Promise<ComponentStatus> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<ComponentStatus>((resolve) => {
      timer = setTimeout(() => resolve('down'), this.config.healthProbeTimeoutMs);
    });
    try {
      return await Promise.race([probe, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeDatabase(): Promise<ComponentStatus> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async probeCacheLockStore(): Promise<ComponentStatus> {
    try {
      await this.redis.ping();
      return 'up';
    } catch {
      return 'down';
    }
  }
}
