import { Type } from 'class-transformer';
import {
  IsDate,
  IsOptional,
  IsString,
  MaxLength,
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'timeOffStartBeforeEnd', async: false })
class TimeOffStartBeforeEndConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const obj = args.object as CreateTimeOffDto;
    return (
      obj.startsAt instanceof Date &&
      obj.endsAt instanceof Date &&
      !Number.isNaN(obj.startsAt.getTime()) &&
      !Number.isNaN(obj.endsAt.getTime()) &&
      obj.startsAt.getTime() < obj.endsAt.getTime()
    );
  }

  defaultMessage(): string {
    return 'validation.timeOff.start_before_end';
  }
}

/**
 * Boundary DTO for declaring doctor time off (FR-004, FR-005).
 */
export class CreateTimeOffDto {
  @Type(() => Date)
  @IsDate({ message: 'validation.timeOff.start_before_end' })
  @Validate(TimeOffStartBeforeEndConstraint)
  readonly startsAt!: Date;

  @Type(() => Date)
  @IsDate({ message: 'validation.timeOff.start_before_end' })
  readonly endsAt!: Date;

  @IsOptional()
  @IsString({ message: 'validation.timeOff.reason_length' })
  @MaxLength(500, { message: 'validation.timeOff.reason_length' })
  readonly reason?: string;
}
