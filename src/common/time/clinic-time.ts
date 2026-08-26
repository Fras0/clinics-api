import { Weekday } from '@prisma/client';
import { DateTime } from 'luxon';

/**
 * Sole luxon boundary for clinic-local IANA timezone arithmetic (FR-031).
 * No other module may import luxon directly.
 */

const LUXON_WEEKDAY_TO_PRISMA: Readonly<Record<number, Weekday>> = {
  1: Weekday.MONDAY,
  2: Weekday.TUESDAY,
  3: Weekday.WEDNESDAY,
  4: Weekday.THURSDAY,
  5: Weekday.FRIDAY,
  6: Weekday.SATURDAY,
  7: Weekday.SUNDAY,
};

export function isValidTimezone(timezone: string): boolean {
  if (typeof timezone !== 'string' || timezone.length === 0) {
    return false;
  }
  // Luxon models "UTC" as a fixed zone; still accept it as a valid IANA alias.
  if (timezone === 'UTC') {
    return true;
  }
  const dt = DateTime.now().setZone(timezone);
  return dt.isValid && dt.zone.type === 'iana';
}

/**
 * Convert a clinic-local calendar date + minutes-from-midnight into a UTC Date.
 */
export function localMinutesToInstant(date: string, minutes: number, timezone: string): Date {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const dt = DateTime.fromObject(
    {
      year: Number(date.slice(0, 4)),
      month: Number(date.slice(5, 7)),
      day: Number(date.slice(8, 10)),
      hour: hours,
      minute: mins,
      second: 0,
      millisecond: 0,
    },
    { zone: timezone },
  );
  if (!dt.isValid) {
    throw new Error(`Invalid local time: ${date} +${minutes}m in ${timezone}`);
  }
  return dt.toJSDate();
}

/** Format an absolute instant as clinic-local "HH:mm". */
export function instantToLocalHhMm(instant: Date, timezone: string): string {
  const dt = DateTime.fromJSDate(instant, { zone: timezone });
  return dt.toFormat('HH:mm');
}

/** Format an absolute instant as clinic-local "YYYY-MM-DD". */
export function localCalendarDate(instant: Date, timezone: string): string {
  const dt = DateTime.fromJSDate(instant, { zone: timezone });
  return dt.toFormat('yyyy-MM-dd');
}

const LUXON_WEEKDAY_TO_NAME = [
  '',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;

export type ClinicWeekdayName = (typeof LUXON_WEEKDAY_TO_NAME)[number] & string;

/** Clinic-local ISO weekday name (MONDAY…SUNDAY) for a UTC instant. */
export function localWeekdayName(instant: Date, timezone: string): ClinicWeekdayName {
  const dt = DateTime.fromJSDate(instant, { zone: timezone });
  return LUXON_WEEKDAY_TO_NAME[dt.weekday] as ClinicWeekdayName;
}

/** Weekday name for a clinic-local calendar date (YYYY-MM-DD). */
export function weekdayForLocalDate(date: string, timezone: string): ClinicWeekdayName {
  const dt = DateTime.fromObject(
    {
      year: Number(date.slice(0, 4)),
      month: Number(date.slice(5, 7)),
      day: Number(date.slice(8, 10)),
      hour: 12,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    { zone: timezone },
  );
  if (!dt.isValid) {
    throw new Error(`Invalid local date: ${date} in ${timezone}`);
  }
  return LUXON_WEEKDAY_TO_NAME[dt.weekday] as ClinicWeekdayName;
}

/**
 * Prisma Weekday for a clinic-local calendar date (Luxon Monday=1 … Sunday=7).
 */
export function localWeekday(date: string, timezone: string): Weekday {
  const dt = DateTime.fromObject(
    {
      year: Number(date.slice(0, 4)),
      month: Number(date.slice(5, 7)),
      day: Number(date.slice(8, 10)),
      hour: 12,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    { zone: timezone },
  );
  if (!dt.isValid) {
    throw new Error(`Invalid local date: ${date} in ${timezone}`);
  }
  const weekday = LUXON_WEEKDAY_TO_PRISMA[dt.weekday];
  if (!weekday) {
    throw new Error(`Unexpected luxon weekday: ${dt.weekday}`);
  }
  return weekday;
}
