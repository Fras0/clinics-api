import { Transform } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

import { IsValidTimezone } from './is-valid-timezone.decorator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Partial clinic update (FR-001). Setting `isActive: false` stops new slot offers.
 */
export class UpdateClinicDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'validation.clinic.name' })
  @MinLength(2, { message: 'validation.clinic.name' })
  @MaxLength(160, { message: 'validation.clinic.name' })
  readonly name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'validation.clinic.addressLine' })
  @MinLength(3, { message: 'validation.clinic.addressLine' })
  @MaxLength(255, { message: 'validation.clinic.addressLine' })
  readonly addressLine?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'validation.clinic.phone' })
  @IsNotEmpty({ message: 'validation.clinic.phone' })
  readonly phone?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'validation.clinic.timezone' })
  @IsValidTimezone({ message: 'validation.clinic.timezone' })
  readonly timezone?: string;

  @IsOptional()
  @IsBoolean()
  readonly isActive?: boolean;
}
