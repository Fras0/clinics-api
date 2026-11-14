import { IsString, MaxLength } from 'class-validator';

export class ReplaceImpressionDto {
  @IsString({ message: 'validation.radiology.impression_length' })
  @MaxLength(4000, { message: 'validation.radiology.impression_length' })
  readonly impression!: string;
}
