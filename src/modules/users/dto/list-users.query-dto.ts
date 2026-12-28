import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class ListUsersQueryDto {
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
  @IsIn(['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'])
  readonly role?: 'ADMIN' | 'DOCTOR' | 'RECEPTIONIST' | 'PATIENT';

  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  readonly status?: 'ACTIVE' | 'SUSPENDED';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  readonly search?: string;
}
