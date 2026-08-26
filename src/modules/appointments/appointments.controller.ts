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

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { AppointmentHistoryService } from './appointment-history.service';
import { AppointmentsService } from './appointments.service';
import { BookAppointmentDto } from './dto/book-appointment.dto';
import { CancelAppointmentDto } from './dto/cancel-appointment.dto';
import { ChangeStatusDto } from './dto/change-status.dto';
import { ListAppointmentsQueryDto } from './dto/list-appointments.query-dto';
import { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';

@Controller('appointments')
export class AppointmentsController {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly history: AppointmentHistoryService,
  ) {}

  @Roles('PATIENT', 'RECEPTIONIST')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  book(@Body() dto: BookAppointmentDto, @CurrentAuth() auth: AuthContext) {
    return this.appointments.book(dto, auth);
  }

  @Get()
  list(@Query() query: ListAppointmentsQueryDto, @CurrentAuth() auth: AuthContext) {
    return this.appointments.list(query, auth);
  }

  @Get(':appointmentId/history')
  async historyFor(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    const events = await this.history.list(appointmentId, auth);
    return { appointmentId, events };
  }

  @Get(':appointmentId')
  getById(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.appointments.getById(appointmentId, auth);
  }

  @Roles('PATIENT', 'RECEPTIONIST', 'ADMIN')
  @Patch(':appointmentId/reschedule')
  reschedule(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: RescheduleAppointmentDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.appointments.reschedule(appointmentId, dto, auth);
  }

  @Roles('PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN')
  @Patch(':appointmentId/cancel')
  cancel(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: CancelAppointmentDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.appointments.cancel(appointmentId, dto.reason, auth);
  }

  @Roles('DOCTOR', 'ADMIN')
  @Patch(':appointmentId/status')
  changeStatus(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: ChangeStatusDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.appointments.changeStatus(appointmentId, dto.status, auth);
  }
}
