import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const normalizeSlug = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

const normalizeEmail = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class CreateTenantAdminDto {
  @Transform(normalizeEmail)
  @IsEmail()
  readonly email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  readonly password!: string;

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

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  readonly phone?: string;
}

export class CreateTenantDto {
  @Transform(normalizeSlug)
  @IsString()
  @MinLength(2)
  @MaxLength(63)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  readonly slug!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  readonly name!: string;

  @ValidateNested()
  @Type(() => CreateTenantAdminDto)
  readonly admin!: CreateTenantAdminDto;
}
