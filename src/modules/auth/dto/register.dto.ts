import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Boundary DTO for patient self-registration (constitution III). Constraint
 * messages are i18n catalog keys (constitution V) resolved per request locale
 * by the global I18nValidationPipe. Password policy: minimum 8 characters, no
 * composition rules (spec clarifications 2026-08-24).
 */
export class RegisterDto {
  @Transform(trim)
  @IsEmail({}, { message: 'validation.email.invalid' })
  readonly email!: string;

  @IsString({ message: 'validation.password.required' })
  @MinLength(8, { message: 'validation.password.minLength' })
  readonly password!: string;

  @Transform(trim)
  @IsString({ message: 'validation.fullName.required' })
  @IsNotEmpty({ message: 'validation.fullName.required' })
  readonly fullName!: string;

  @Transform(trim)
  @IsString({ message: 'validation.phone.required' })
  @IsNotEmpty({ message: 'validation.phone.required' })
  readonly phone!: string;
}
