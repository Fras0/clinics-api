import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Roles } from '../../common/decorators/roles.decorator';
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
  getAnalytics(@Query() query: AdminAnalyticsQueryDto) {
    return this.analytics.getReview(query, new Date());
  }
}
