import { IsDateString, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { AppointmentStatus } from '@prisma/client';

import { PaginationQueryDto } from '../../../common/dto/pagination.query-dto';

/**
 * Boundary query DTO for GET /appointments (FR-025, FR-026).
 * `from`/`to` are required for RECEPTIONIST and ADMIN — enforced in the service
 * because the DTO cannot see the caller's role.
 */
export class ListAppointmentsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsDateString({}, { message: 'validation.appointment.date_range_required' })
  readonly from?: string;

  @IsOptional()
  @IsDateString({}, { message: 'validation.appointment.date_range_required' })
  readonly to?: string;

  @IsOptional()
  @IsEnum(AppointmentStatus, { message: 'validation.appointment.status' })
  readonly status?: AppointmentStatus;

  @IsOptional()
  @IsUUID('4')
  readonly clinicId?: string;

  @IsOptional()
  @IsUUID('4')
  readonly doctorId?: string;

  @IsOptional()
  @IsUUID('4')
  readonly patientId?: string;
}
