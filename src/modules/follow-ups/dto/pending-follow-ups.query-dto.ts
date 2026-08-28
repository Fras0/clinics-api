import { IsOptional, IsUUID } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination.query-dto';

/**
 * Query DTO for GET /follow-ups/pending (FR-026).
 */
export class PendingFollowUpsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID('4')
  readonly clinicId?: string;
}
