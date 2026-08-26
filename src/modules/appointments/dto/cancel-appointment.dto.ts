import { IsString, Length } from 'class-validator';

/**
 * Boundary DTO for PATCH /appointments/:id/cancel (FR-020).
 */
export class CancelAppointmentDto {
  @IsString({ message: 'validation.appointment.reason_required' })
  @Length(1, 500, { message: 'validation.appointment.reason_required' })
  readonly reason!: string;
}
