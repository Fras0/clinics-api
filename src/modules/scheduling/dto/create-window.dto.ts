import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsUUID,
  Max,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { Weekday } from '@prisma/client';

@ValidatorConstraint({ name: 'windowStartBeforeEnd', async: false })
class WindowStartBeforeEndConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const obj = args.object as CreateWindowDto;
    return (
      typeof obj.startMinute === 'number' &&
      typeof obj.endMinute === 'number' &&
      obj.startMinute < obj.endMinute
    );
  }

  defaultMessage(): string {
    return 'validation.schedule.start_before_end';
  }
}

/**
 * Boundary DTO for publishing a doctor working window (FR-002, FR-003).
 */
export class CreateWindowDto {
  @IsUUID('4')
  readonly clinicId!: string;

  @IsEnum(Weekday, { message: 'validation.schedule.weekday' })
  readonly weekday!: Weekday;

  @Type(() => Number)
  @IsInt({ message: 'validation.schedule.minute_range' })
  @Min(0, { message: 'validation.schedule.minute_range' })
  @Max(1439, { message: 'validation.schedule.minute_range' })
  @Validate(WindowStartBeforeEndConstraint)
  readonly startMinute!: number;

  @Type(() => Number)
  @IsInt({ message: 'validation.schedule.minute_range' })
  @Min(1, { message: 'validation.schedule.minute_range' })
  @Max(1440, { message: 'validation.schedule.minute_range' })
  readonly endMinute!: number;

  @Type(() => Number)
  @IsInt({ message: 'validation.schedule.slot_minutes' })
  @Min(5, { message: 'validation.schedule.slot_minutes' })
  @Max(240, { message: 'validation.schedule.slot_minutes' })
  readonly slotMinutes!: number;
}
