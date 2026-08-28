import { IsInt, IsOptional, IsString, Length, Min } from 'class-validator';

/**
 * One medication line on a prescription (FR-016).
 */
export class PrescriptionItemDto {
  @IsString({ message: 'validation.prescriptions.medication_name_required' })
  @Length(1, 200, { message: 'validation.prescriptions.medication_name_required' })
  readonly medicationName!: string;

  @IsString({ message: 'validation.prescriptions.dosage_required' })
  @Length(1, 100, { message: 'validation.prescriptions.dosage_required' })
  readonly dosage!: string;

  @IsString({ message: 'validation.prescriptions.frequency_required' })
  @Length(1, 100, { message: 'validation.prescriptions.frequency_required' })
  readonly frequency!: string;

  @IsInt({ message: 'validation.prescriptions.duration_days_positive' })
  @Min(1, { message: 'validation.prescriptions.duration_days_positive' })
  readonly durationDays!: number;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  readonly instructions?: string;
}
