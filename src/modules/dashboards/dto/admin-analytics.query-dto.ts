import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsUUID,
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

/** Query DTO for `GET /dashboards/admin/analytics`. Range order is a domain error. */
export class AdminAnalyticsQueryDto {
  @Validate(RealCalendarDateConstraint, ['validation.dashboards.start_date'])
  readonly startDate!: string;

  @Validate(RealCalendarDateConstraint, ['validation.dashboards.end_date'])
  readonly endDate!: string;

  @IsOptional()
  @IsUUID('4', { message: 'validation.dashboards.clinic_id' })
  readonly clinicId?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }): unknown => {
    if (value === true || value === 'true') {
      return true;
    }
    if (value === false || value === 'false') {
      return false;
    }
    return value;
  })
  @IsBoolean({ message: 'validation.dashboards.force_refresh' })
  readonly forceRefresh?: boolean;
}
