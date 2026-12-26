import { Type } from 'class-transformer';
import {
  IsOptional,
  IsString,
  MaxLength,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { ApiHideProperty } from '@nestjs/swagger';

import { VitalsDto } from './vitals.dto';

@ValidatorConstraint({ name: 'amendmentNotEmpty', async: false })
class AmendmentNotEmptyConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const dto = args.object as AmendMedicalRecordDto;
    return (
      dto.chiefComplaint !== undefined ||
      dto.diagnosis !== undefined ||
      dto.clinicalNotes !== undefined ||
      dto.vitals !== undefined
    );
  }

  defaultMessage(): string {
    return 'validation.medicalRecords.amendment_empty';
  }
}

/** Boundary DTO for PATCH /medical-records/:recordId (FR-006). */
export class AmendMedicalRecordDto {
  @ApiHideProperty()
  @Validate(AmendmentNotEmptyConstraint)
  readonly _amendmentNotEmpty?: undefined;
  @IsOptional()
  @IsString({ message: 'validation.medicalRecords.chief_complaint_required' })
  @MaxLength(500, { message: 'validation.medicalRecords.chief_complaint_too_long' })
  readonly chiefComplaint?: string;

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
