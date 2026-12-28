import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminAnalyticsQueryDto } from './dto/admin-analytics.query-dto';

@ApiTags('dashboards')
@ApiBearerAuth()
@Controller('dashboards/admin')
export class AdminAnalyticsController {
  constructor(private readonly analytics: AdminAnalyticsService) {}

  @Roles('ADMIN')
  @Get('analytics')
  @ApiOperation({
    summary: 'Read clinic analytics',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  getAnalytics(@Query() query: AdminAnalyticsQueryDto, @CurrentAuth() auth: AuthContext) {
    return this.analytics.getReview(auth, query, new Date());
  }
}
