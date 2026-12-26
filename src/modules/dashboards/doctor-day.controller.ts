import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { DoctorDayQueryDto } from './dto/doctor-day.query-dto';
import { DoctorDayService } from './doctor-day.service';

@ApiTags('dashboards')
@ApiBearerAuth()
@Controller('dashboards/doctor')
export class DoctorDayController {
  constructor(private readonly days: DoctorDayService) {}

  @Roles('DOCTOR')
  @Get('daily')
  @ApiOperation({
    summary: 'Read the doctor daily dashboard',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  getDaily(@Query() query: DoctorDayQueryDto, @CurrentAuth() auth: AuthContext) {
    return this.days.getDay(auth.userId, query, new Date());
  }
}
