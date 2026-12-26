import {
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  Validate,
} from 'class-validator';
import { IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { ApiHideProperty } from '@nestjs/swagger';

import { VITAL_RANGES } from '../../../common/vitals/vital-ranges';

@ValidatorConstraint({ name: 'bloodPressureOrder', async: false })
class BloodPressureOrderConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const vitals = args.object as VitalsDto;
    if (vitals.systolicMmHg === undefined || vitals.diastolicMmHg === undefined) {
      return true;
    }
    return vitals.systolicMmHg > vitals.diastolicMmHg;
  }

  defaultMessage(): string {
    return 'validation.vitals.blood_pressure_inverted';
  }
}

/**
 * Optional vitals payload (FR-005). Each measurement is independently optional
 * and range-validated against the shared bounds table.
 */
export class VitalsDto {
  @ApiHideProperty()
  @Validate(BloodPressureOrderConstraint)
  readonly _bloodPressureOrder?: undefined;
  @IsOptional()
  @IsNumber({}, { message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.temperatureCelsius.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.temperatureCelsius.max, { message: 'validation.vitals.out_of_range' })
  readonly temperatureCelsius?: number;

  @IsOptional()
  @IsInt({ message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.systolicMmHg.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.systolicMmHg.max, { message: 'validation.vitals.out_of_range' })
  readonly systolicMmHg?: number;

  @IsOptional()
  @IsInt({ message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.diastolicMmHg.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.diastolicMmHg.max, { message: 'validation.vitals.out_of_range' })
  readonly diastolicMmHg?: number;

  @IsOptional()
  @IsInt({ message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.pulseBpm.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.pulseBpm.max, { message: 'validation.vitals.out_of_range' })
  readonly pulseBpm?: number;

  @IsOptional()
  @IsInt({ message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.respiratoryRatePerMin.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.respiratoryRatePerMin.max, { message: 'validation.vitals.out_of_range' })
  readonly respiratoryRatePerMin?: number;

  @IsOptional()
  @IsInt({ message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.oxygenSaturationPct.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.oxygenSaturationPct.max, { message: 'validation.vitals.out_of_range' })
  readonly oxygenSaturationPct?: number;

  @IsOptional()
  @IsNumber({}, { message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.weightKg.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.weightKg.max, { message: 'validation.vitals.out_of_range' })
  readonly weightKg?: number;

  @IsOptional()
  @IsNumber({}, { message: 'validation.vitals.not_a_number' })
  @Min(VITAL_RANGES.heightCm.min, { message: 'validation.vitals.out_of_range' })
  @Max(VITAL_RANGES.heightCm.max, { message: 'validation.vitals.out_of_range' })
  readonly heightCm?: number;
}
