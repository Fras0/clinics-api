import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const normalizeEmail = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class CreateDoctorDto {
  @Transform(normalizeEmail)
  @IsEmail()
  readonly email!: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  readonly password?: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  readonly firstName!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  readonly lastName!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  readonly specialty!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  readonly phone?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  readonly bio?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'ON_LEAVE'])
  readonly status?: 'ACTIVE' | 'ON_LEAVE';
}
