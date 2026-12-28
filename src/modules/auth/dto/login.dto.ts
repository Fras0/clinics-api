import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const normalizeSlug = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/**
 * Boundary DTO for credential sign-in. Password length is a shape-only check:
 * wrong VALUES always yield the single generic invalid-credentials failure.
 */
export class LoginDto {
  @IsOptional()
  @Transform(normalizeSlug)
  @IsString()
  @MaxLength(63)
  readonly tenantSlug?: string;

  @Transform(trim)
  @IsEmail({}, { message: 'validation.email.invalid' })
  readonly email!: string;

  @IsString({ message: 'validation.password.required' })
  @MinLength(8, { message: 'validation.password.minLength' })
  readonly password!: string;
}
