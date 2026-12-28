import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { requireTenantId, TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { AppointmentHistoryService } from './appointment-history.service';
import { AppointmentsService } from './appointments.service';
import { BookAppointmentDto } from './dto/book-appointment.dto';
import { CancelAppointmentDto } from './dto/cancel-appointment.dto';
import { ChangeStatusDto } from './dto/change-status.dto';
import { ListAppointmentsQueryDto } from './dto/list-appointments.query-dto';
import { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';

@ApiTags('appointments')
@ApiBearerAuth()
@TenantScoped()
@Controller('appointments')
export class AppointmentsController {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly history: AppointmentHistoryService,
  ) {}

  @Roles('PATIENT', 'RECEPTIONIST')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Book an appointment',
    description: 'Requires a session credential. Roles: PATIENT, RECEPTIONIST.',
  })
  book(@Body() dto: BookAppointmentDto, @CurrentAuth() auth: AuthContext) {
    requireTenantId(auth);
    return this.appointments.book(dto, auth);
  }

  @Get()
  @ApiOperation({
    summary: 'List appointments',
    description: 'Requires a session credential.',
  })
  list(@Query() query: ListAppointmentsQueryDto, @CurrentAuth() auth: AuthContext) {
    requireTenantId(auth);
    return this.appointments.list(query, auth);
  }

  @Get(':appointmentId/history')
  @ApiOperation({
    summary: 'Read appointment history',
    description: 'Requires a session credential.',
  })
  async historyFor(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    requireTenantId(auth);
    const events = await this.history.list(appointmentId, auth);
    return { appointmentId, events };
  }

  @Get(':appointmentId')
  @ApiOperation({
    summary: 'Read one appointment',
    description: 'Requires a session credential.',
  })
  getById(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    requireTenantId(auth);
    return this.appointments.getById(appointmentId, auth);
  }

  @Roles('PATIENT', 'RECEPTIONIST', 'ADMIN')
  @Patch(':appointmentId/reschedule')
  @ApiOperation({
    summary: 'Reschedule an appointment',
    description: 'Requires a session credential. Roles: PATIENT, RECEPTIONIST, ADMIN.',
  })
  reschedule(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: RescheduleAppointmentDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    requireTenantId(auth);
    return this.appointments.reschedule(appointmentId, dto, auth);
  }

  @Roles('PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN')
  @Patch(':appointmentId/cancel')
  @ApiOperation({
    summary: 'Cancel an appointment',
    description: 'Requires a session credential. Roles: PATIENT, DOCTOR, RECEPTIONIST, ADMIN.',
  })
  cancel(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: CancelAppointmentDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    requireTenantId(auth);
    return this.appointments.cancel(appointmentId, dto.reason, auth);
  }

  @Roles('DOCTOR', 'ADMIN')
  @Patch(':appointmentId/status')
  @ApiOperation({
    summary: 'Change appointment status',
    description: 'Requires a session credential. Roles: DOCTOR, ADMIN.',
  })
  changeStatus(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: ChangeStatusDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    requireTenantId(auth);
    return this.appointments.changeStatus(appointmentId, dto.status, auth);
  }
}
