import { IsIn, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination.query-dto';

export class ListDiagnosticDiagramsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['LINE_CHART', 'BAR_CHART', 'RADAR_CHART'], { message: 'validation.diagrams.category' })
  readonly category?: 'LINE_CHART' | 'BAR_CHART' | 'RADAR_CHART';
}
