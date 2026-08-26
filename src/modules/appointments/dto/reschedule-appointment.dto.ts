import { Allow, IsDate } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Boundary DTO for PATCH /appointments/:id/reschedule (FR-018, FR-019).
 * Only `startsAt` is accepted. `doctorId` / `clinicId` are `@Allow()`ed so
 * whitelist keeps them for an explicit `RescheduleImmutableFieldsError` in the
 * service rather than silently stripping them.
 */
export class RescheduleAppointmentDto {
  @Type(() => Date)
  @IsDate({ message: 'validation.appointment.starts_at' })
  readonly startsAt!: Date;

  /** Forbidden — presence is rejected in AppointmentsService.reschedule. */
  @Allow()
  readonly doctorId?: unknown;

  /** Forbidden — presence is rejected in AppointmentsService.reschedule. */
  @Allow()
  readonly clinicId?: unknown;
}
