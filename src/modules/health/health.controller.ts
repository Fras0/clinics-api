import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';

import { HealthService, type HealthReport } from './health.service';

/**
 * Public, un-versioned, unauthenticated liveness endpoint (contracts/health.md).
 * Exempt from the `/api/v1` business namespace via setGlobalPrefix exclude.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  async getHealth(@Res({ passthrough: true }) res: Response): Promise<HealthReport> {
    const report = await this.healthService.getHealthReport();
    res.status(report.status === 'unhealthy' ? 503 : 200);
    return report;
  }
}
