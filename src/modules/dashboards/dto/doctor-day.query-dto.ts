import {
  IsOptional,
  Validate,
  type ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

import { isRealCalendarDate } from '../dashboard-dates';

@ValidatorConstraint({ name: 'dashboardRealCalendarDate', async: false })
class RealCalendarDateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && isRealCalendarDate(value);
  }

  defaultMessage(args: ValidationArguments): string {
    const key = args.constraints[0];
    return typeof key === 'string' ? key : 'validation.dashboards.date';
  }
}

/** Query DTO for `GET /dashboards/doctor/daily`. */
export class DoctorDayQueryDto {
  @IsOptional()
  @Validate(RealCalendarDateConstraint, ['validation.dashboards.date'])
  readonly date?: string;
}
