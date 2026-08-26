import { AppointmentStatus } from '@prisma/client';
import { IsIn } from 'class-validator';

const CHANGEABLE_STATUSES = [
  AppointmentStatus.IN_PROGRESS,
  AppointmentStatus.COMPLETED,
  AppointmentStatus.NO_SHOW,
] as const;

export type ChangeableAppointmentStatus = (typeof CHANGEABLE_STATUSES)[number];

/**
 * Boundary DTO for PATCH /appointments/:id/status (FR-017, FR-022, FR-023).
 * Cancel uses its own route; only progress/no-show statuses are accepted here.
 */
export class ChangeStatusDto {
  @IsIn([...CHANGEABLE_STATUSES], { message: 'validation.appointment.status' })
  readonly status!: ChangeableAppointmentStatus;
}
