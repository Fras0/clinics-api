import { Controller, Get, Query } from '@nestjs/common';

import { Roles } from '../../common/decorators/roles.decorator';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminAnalyticsQueryDto } from './dto/admin-analytics.query-dto';

@Controller('dashboards/admin')
export class AdminAnalyticsController {
  constructor(private readonly analytics: AdminAnalyticsService) {}

  @Roles('ADMIN')
  @Get('analytics')
  getAnalytics(@Query() query: AdminAnalyticsQueryDto) {
    return this.analytics.getReview(query, new Date());
  }
}
