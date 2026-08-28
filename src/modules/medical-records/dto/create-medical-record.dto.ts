import { Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { VitalsDto } from './vitals.dto';

/** Boundary DTO for POST /medical-records (FR-001). */
export class CreateMedicalRecordDto {
  @IsUUID('4')
  readonly appointmentId!: string;

  @IsString({ message: 'validation.medicalRecords.chief_complaint_required' })
  @IsNotEmpty({ message: 'validation.medicalRecords.chief_complaint_required' })
  @MaxLength(500, { message: 'validation.medicalRecords.chief_complaint_too_long' })
  readonly chiefComplaint!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'validation.medicalRecords.diagnosis_too_long' })
  readonly diagnosis?: string;

  @IsOptional()
  @IsString()
  readonly clinicalNotes?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => VitalsDto)
  readonly vitals?: VitalsDto;
}
