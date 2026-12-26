import { ClinicalAccessOutcome } from '@prisma/client';
import { IsIn, IsISO8601, IsOptional, IsUUID, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination.query-dto';

export class ListClinicalAccessAuditsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID('4', { message: 'validation.audit.patient_id' })
  readonly patientId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'validation.audit.requester_id' })
  readonly requesterId?: string;

  @IsOptional()
  @MaxLength(64, { message: 'validation.audit.resource' })
  readonly resource?: string;

  @IsOptional()
  @IsIn(['GRANTED', 'REFUSED'], { message: 'validation.audit.outcome' })
  readonly outcome?: ClinicalAccessOutcome;

  @IsOptional()
  @IsISO8601({}, { message: 'validation.audit.from' })
  readonly from?: string;

  @IsOptional()
  @IsISO8601({}, { message: 'validation.audit.to' })
  readonly to?: string;
}
