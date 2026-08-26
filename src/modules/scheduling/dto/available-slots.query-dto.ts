import {
  IsUUID,
  Matches,
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';

/** Matches config default `APPOINTMENT_BOOKING_HORIZON_DAYS`. */
export const DEFAULT_BOOKING_HORIZON_DAYS = 90;

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

function utcTodayYyyyMmDd(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function addUtcCalendarDays(yyyyMmDd: string, days: number): string {
  const instant = new Date(`${yyyyMmDd}T00:00:00.000Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

@ValidatorConstraint({ name: 'slotDateFormat', async: false })
class SlotDateFormatConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !DATE_YYYY_MM_DD.test(value)) {
      return false;
    }
    const [y, m, d] = value.split('-').map(Number);
    const dt = new Date(Date.UTC(y!, m! - 1, d!));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
  }

  defaultMessage(): string {
    return 'validation.date.format';
  }
}

@ValidatorConstraint({ name: 'slotDateNotPast', async: false })
class SlotDateNotPastConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !DATE_YYYY_MM_DD.test(value)) {
      return true;
    }
    return value >= utcTodayYyyyMmDd();
  }

  defaultMessage(): string {
    return 'validation.date.past';
  }
}

@ValidatorConstraint({ name: 'slotDateWithinHorizon', async: false })
class SlotDateWithinHorizonConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (typeof value !== 'string' || !DATE_YYYY_MM_DD.test(value)) {
      return true;
    }
    const horizon =
      typeof args.constraints[0] === 'number' ? args.constraints[0] : DEFAULT_BOOKING_HORIZON_DAYS;
    const today = utcTodayYyyyMmDd();
    const maxDate = addUtcCalendarDays(today, horizon);
    return value <= maxDate;
  }

  defaultMessage(): string {
    return 'validation.date.beyond_horizon';
  }
}

/**
 * Query DTO for `GET /doctors/:doctorId/available-slots` (FR-010).
 */
export class AvailableSlotsQueryDto {
  @Matches(DATE_YYYY_MM_DD, { message: 'validation.date.format' })
  @Validate(SlotDateFormatConstraint)
  @Validate(SlotDateNotPastConstraint)
  @Validate(SlotDateWithinHorizonConstraint, [DEFAULT_BOOKING_HORIZON_DAYS])
  readonly date!: string;

  @IsUUID('4')
  readonly clinicId!: string;
}
