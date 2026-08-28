import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';

import { PrescriptionItemDto } from './prescription-item.dto';

/**
 * Boundary DTO for POST /medical-records/:recordId/prescriptions (FR-015 through FR-017).
 */
export class IssuePrescriptionDto {
  @IsOptional()
  @IsString()
  @Length(1, 1000)
  readonly closingNote?: string;

  @ArrayMinSize(1, { message: 'validation.prescriptions.items_required' })
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  readonly items!: PrescriptionItemDto[];
}
