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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CreateTimeOffDto } from './dto/create-time-off.dto';
import { CreateWindowDto } from './dto/create-window.dto';
import { SchedulesService } from './schedules.service';

/**
 * Doctor working windows and time off (FR-002 – FR-006).
 * `/doctors/me/...` is for the authenticated doctor; `/doctors/:doctorId/...` is ADMIN.
 */
@ApiTags('scheduling')
@ApiBearerAuth()
@TenantScoped()
@Controller('doctors')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  // --- me mount (DOCTOR) — declared before :doctorId so "me" is not captured ---

  @Roles('DOCTOR')
  @Post('me/schedule')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a working window for the signed-in doctor',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  createMyWindow(@Body() dto: CreateWindowDto, @CurrentAuth() auth: AuthContext) {
    return this.schedules.createWindow(auth.userId, dto, auth);
  }

  @Roles('DOCTOR')
  @Delete('me/schedule/:windowId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a working window for the signed-in doctor',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  async deleteMyWindow(
    @Param('windowId', new ParseUUIDPipe({ version: '4' })) windowId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<void> {
    await this.schedules.deleteWindow(auth.userId, windowId, auth);
  }

  @Roles('DOCTOR')
  @Post('me/time-off')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create time off for the signed-in doctor',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  createMyTimeOff(@Body() dto: CreateTimeOffDto, @CurrentAuth() auth: AuthContext) {
    return this.schedules.createTimeOff(auth.userId, dto, auth);
  }

  @Roles('DOCTOR')
  @Delete('me/time-off/:timeOffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete time off for the signed-in doctor',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  async deleteMyTimeOff(
    @Param('timeOffId', new ParseUUIDPipe({ version: '4' })) timeOffId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<void> {
    await this.schedules.deleteTimeOff(auth.userId, timeOffId, auth);
  }

  // --- admin / public-read mount ---

  @Roles('ADMIN')
  @Post(':doctorId/schedule')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a working window for a doctor',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  createWindow(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Body() dto: CreateWindowDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.schedules.createWindow(doctorId, dto, auth);
  }

  @Get(':doctorId/schedule')
  @ApiOperation({
    summary: 'Read a doctor schedule',
    description: 'Requires a session credential.',
  })
  getSchedule(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.schedules.getSchedule(doctorId, auth);
  }

  @Roles('ADMIN')
  @Delete(':doctorId/schedule/:windowId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a doctor working window',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  async deleteWindow(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Param('windowId', new ParseUUIDPipe({ version: '4' })) windowId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<void> {
    await this.schedules.deleteWindow(doctorId, windowId, auth);
  }

  @Roles('ADMIN')
  @Post(':doctorId/time-off')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create time off for a doctor',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  createTimeOff(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Body() dto: CreateTimeOffDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.schedules.createTimeOff(doctorId, dto, auth);
  }

  @Roles('ADMIN')
  @Delete(':doctorId/time-off/:timeOffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete time off for a doctor',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  async deleteTimeOff(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Param('timeOffId', new ParseUUIDPipe({ version: '4' })) timeOffId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<void> {
    await this.schedules.deleteTimeOff(doctorId, timeOffId, auth);
  }
}
