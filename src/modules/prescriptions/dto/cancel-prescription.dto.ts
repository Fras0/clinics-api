import { IsString, Length } from 'class-validator';

/**
 * Boundary DTO for PATCH /prescriptions/:prescriptionId/cancel (FR-020).
 */
export class CancelPrescriptionDto {
  @IsString({ message: 'validation.prescriptions.cancellation_reason_required' })
  @Length(1, 500, { message: 'validation.prescriptions.cancellation_reason_required' })
  readonly reason!: string;
}
