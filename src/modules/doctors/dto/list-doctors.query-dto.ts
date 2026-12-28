import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class ListDoctorsQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  readonly page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  readonly limit: number = 20;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  readonly search?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  readonly specialty?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'ON_LEAVE'])
  readonly status?: 'ACTIVE' | 'ON_LEAVE';

  @IsOptional()
  @IsUUID()
  readonly clinicId?: string;
}
