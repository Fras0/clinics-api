import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

import { IsValidTimezone } from './is-valid-timezone.decorator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Boundary DTO for clinic creation (FR-001, FR-031).
 */
export class CreateClinicDto {
  @Transform(trim)
  @IsString({ message: 'validation.clinic.name' })
  @MinLength(2, { message: 'validation.clinic.name' })
  @MaxLength(160, { message: 'validation.clinic.name' })
  readonly name!: string;

  @Transform(trim)
  @IsString({ message: 'validation.clinic.addressLine' })
  @MinLength(3, { message: 'validation.clinic.addressLine' })
  @MaxLength(255, { message: 'validation.clinic.addressLine' })
  readonly addressLine!: string;

  @Transform(trim)
  @IsString({ message: 'validation.clinic.phone' })
  @IsNotEmpty({ message: 'validation.clinic.phone' })
  readonly phone!: string;

  @Transform(trim)
  @IsString({ message: 'validation.clinic.timezone' })
  @IsValidTimezone({ message: 'validation.clinic.timezone' })
  readonly timezone!: string;
}
