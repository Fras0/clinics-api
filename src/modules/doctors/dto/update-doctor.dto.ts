import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateDoctorDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  readonly firstName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  readonly lastName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  readonly specialty?: string;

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
