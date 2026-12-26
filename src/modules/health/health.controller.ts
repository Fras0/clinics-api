import { Controller, Get, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { Public } from '../../common/decorators/public.decorator';
import { HealthService, type HealthReport } from './health.service';

/**
 * Public, un-versioned, unauthenticated liveness endpoint (contracts/health.md).
 * Exempt from the `/api/v1` business namespace via setGlobalPrefix exclude and
 * from the global JwtAuthGuard via @Public().
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Report clinic system health',
    description: 'Public health probe. No session credential is required.',
  })
  @ApiOkResponse({ description: 'Health report for the API and its stores.' })
  async getHealth(@Res({ passthrough: true }) res: Response): Promise<HealthReport> {
    const report = await this.healthService.getHealthReport();
    res.status(report.status === 'unhealthy' ? 503 : 200);
    return report;
  }

  @Public()
  @Get('live')
  @ApiOperation({
    summary: 'Report process liveness',
    description: 'Public liveness probe. Does not check dependencies.',
  })
  getLive(): { status: 'ok' } {
    return this.healthService.getLiveReport();
  }

  @Public()
  @Get('ready')
  @ApiOperation({
    summary: 'Report traffic readiness',
    description: 'Public readiness probe. Ready only when PostgreSQL and Redis are reachable.',
  })
  async getReady(@Res({ passthrough: true }) res: Response): Promise<{
    status: 'ready' | 'not_ready';
    components: { database: 'up' | 'down'; cacheLockStore: 'up' | 'down' };
  }> {
    const report = await this.healthService.getReadyReport();
    res.status(report.status === 'ready' ? 200 : 503);
    return report;
  }
}
