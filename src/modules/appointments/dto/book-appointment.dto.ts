import { Type } from 'class-transformer';
import { IsDate, IsOptional, IsUUID } from 'class-validator';

/**
 * Boundary DTO for POST /appointments (FR-011 – FR-015).
 * `patientId` is required for receptionists and must equal the caller for patients —
 * role rules are enforced in AppointmentsService.
 */
export class BookAppointmentDto {
  @IsUUID('4')
  readonly doctorId!: string;

  @IsUUID('4')
  readonly clinicId!: string;

  @Type(() => Date)
  @IsDate({ message: 'validation.appointment.starts_at' })
  readonly startsAt!: Date;

  @IsOptional()
  @IsUUID('4', { message: 'validation.appointment.patient_required' })
  readonly patientId?: string;
}
