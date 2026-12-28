import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateTherapyCategoryDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  readonly name!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  readonly description!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  readonly iconName!: string;
}
