import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CreateTimeOffDto } from './dto/create-time-off.dto';
import { CreateWindowDto } from './dto/create-window.dto';
import { SchedulesService } from './schedules.service';

/**
 * Doctor working windows and time off (FR-002 – FR-006).
 * `/doctors/me/...` is for the authenticated doctor; `/doctors/:doctorId/...` is ADMIN.
 */
@Controller('doctors')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  // --- me mount (DOCTOR) — declared before :doctorId so "me" is not captured ---

  @Roles('DOCTOR')
  @Post('me/schedule')
  @HttpCode(HttpStatus.CREATED)
  createMyWindow(@Body() dto: CreateWindowDto, @CurrentAuth() auth: AuthContext) {
    return this.schedules.createWindow(auth.userId, dto);
  }

  @Roles('DOCTOR')
  @Delete('me/schedule/:windowId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMyWindow(
    @Param('windowId', new ParseUUIDPipe({ version: '4' })) windowId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<void> {
    await this.schedules.deleteWindow(auth.userId, windowId);
  }

  @Roles('DOCTOR')
  @Post('me/time-off')
  @HttpCode(HttpStatus.CREATED)
  createMyTimeOff(@Body() dto: CreateTimeOffDto, @CurrentAuth() auth: AuthContext) {
    return this.schedules.createTimeOff(auth.userId, dto);
  }

  @Roles('DOCTOR')
  @Delete('me/time-off/:timeOffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMyTimeOff(
    @Param('timeOffId', new ParseUUIDPipe({ version: '4' })) timeOffId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<void> {
    await this.schedules.deleteTimeOff(auth.userId, timeOffId);
  }

  // --- admin / public-read mount ---

  @Roles('ADMIN')
  @Post(':doctorId/schedule')
  @HttpCode(HttpStatus.CREATED)
  createWindow(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Body() dto: CreateWindowDto,
  ) {
    return this.schedules.createWindow(doctorId, dto);
  }

  @Get(':doctorId/schedule')
  getSchedule(@Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string) {
    return this.schedules.getSchedule(doctorId);
  }

  @Roles('ADMIN')
  @Delete(':doctorId/schedule/:windowId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteWindow(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Param('windowId', new ParseUUIDPipe({ version: '4' })) windowId: string,
  ): Promise<void> {
    await this.schedules.deleteWindow(doctorId, windowId);
  }

  @Roles('ADMIN')
  @Post(':doctorId/time-off')
  @HttpCode(HttpStatus.CREATED)
  createTimeOff(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Body() dto: CreateTimeOffDto,
  ) {
    return this.schedules.createTimeOff(doctorId, dto);
  }

  @Roles('ADMIN')
  @Delete(':doctorId/time-off/:timeOffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteTimeOff(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Param('timeOffId', new ParseUUIDPipe({ version: '4' })) timeOffId: string,
  ): Promise<void> {
    await this.schedules.deleteTimeOff(doctorId, timeOffId);
  }
}
