import { Type } from 'class-transformer';
import { IsEmail, IsInt, Min } from 'class-validator';

/**
 * Boundary DTO (constitution III). Constraint messages are i18n catalog keys
 * (constitution V) — resolved per request locale by the global I18nValidationPipe.
 */
export class DemoValidateDto {
  @IsEmail({}, { message: 'validation.email.invalid' })
  readonly email!: string;

  @Type(() => Number)
  @IsInt({ message: 'validation.age.integer' })
  @Min(0, { message: 'validation.age.positive' })
  readonly age!: number;
}
