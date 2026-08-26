import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

import { DEFAULT_PAGE_SIZE } from '../pagination';

/**
 * Shared offset-pagination query DTO (FR-025). Over-cap page sizes are rejected
 * by the global pipe rather than silently clamped.
 */
export class PaginationQueryDto {
  @Type(() => Number)
  @IsInt({ message: 'validation.pagination.page_min' })
  @Min(1, { message: 'validation.pagination.page_min' })
  readonly page: number = 1;

  @Type(() => Number)
  @IsInt({ message: 'validation.pagination.page_size_min' })
  @Min(1, { message: 'validation.pagination.page_size_min' })
  @Max(100, { message: 'validation.pagination.page_size_max' })
  readonly pageSize: number = DEFAULT_PAGE_SIZE;
}
