import { Type, Transform } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { AssertDiagram } from './assert-diagram.constraint';

export class ReferenceBandDto {
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'validation.diagrams.value' })
  readonly lower!: number;

  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'validation.diagrams.value' })
  readonly upper!: number;
}

export class LineChartPointDto {
  @IsString({ message: 'validation.diagrams.measured_at' })
  readonly measuredAt!: string;

  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'validation.diagrams.value' })
  readonly value!: number;
}

export class ChartItemDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'validation.diagrams.label' })
  @MinLength(1, { message: 'validation.diagrams.label' })
  @MaxLength(80, { message: 'validation.diagrams.label' })
  readonly label!: string;

  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'validation.diagrams.value' })
  readonly value!: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReferenceBandDto)
  readonly referenceBand?: ReferenceBandDto;
}

export class CreateDiagnosticDiagramDto {
  @IsUUID('4', { message: 'validation.diagrams.patient_id' })
  readonly patientId!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'validation.diagrams.test_name' })
  @MinLength(1, { message: 'validation.diagrams.test_name' })
  @MaxLength(120, { message: 'validation.diagrams.test_name' })
  readonly testName!: string;

  @AssertDiagram()
  @IsIn(['LINE_CHART', 'BAR_CHART', 'RADAR_CHART'], { message: 'validation.diagrams.category' })
  readonly category!: 'LINE_CHART' | 'BAR_CHART' | 'RADAR_CHART';

  @IsOptional()
  @IsString({ message: 'validation.diagrams.unit_length' })
  @MaxLength(40, { message: 'validation.diagrams.unit_length' })
  readonly unit?: string;

  @IsString({ message: 'validation.diagrams.recorded_at' })
  readonly recordedAt!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReferenceBandDto)
  readonly referenceBand?: ReferenceBandDto;

  @IsOptional()
  @IsArray({ message: 'validation.diagrams.points' })
  @ValidateNested({ each: true })
  @Type(() => LineChartPointDto)
  readonly points?: LineChartPointDto[];

  @IsOptional()
  @IsArray({ message: 'validation.diagrams.items' })
  @ValidateNested({ each: true })
  @Type(() => ChartItemDto)
  readonly items?: ChartItemDto[];
}
