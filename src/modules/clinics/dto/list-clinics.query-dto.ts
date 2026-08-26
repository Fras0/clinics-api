import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination.query-dto';

/**
 * Clinic list query: shared pagination plus optional inactive inclusion.
 */
export class ListClinicsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }): boolean => {
    if (value === undefined || value === null || value === '') {
      return false;
    }
    if (value === true || value === 'true' || value === '1') {
      return true;
    }
    if (value === false || value === 'false' || value === '0') {
      return false;
    }
    return false;
  })
  @IsBoolean()
  readonly includeInactive: boolean = false;
}
