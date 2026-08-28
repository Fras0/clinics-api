import { localCalendarDate, localMinutesToInstant } from '../../common/time/clinic-time';

function utcCalendarDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

function calendarDaysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00.000Z`);
  const to = Date.parse(`${toDate}T00:00:00.000Z`);
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

function resolveCalendarDate(value: string | Date, timezone: string): string {
  return typeof value === 'string' ? value : localCalendarDate(value, timezone);
}

/**
 * Derive the recommended follow-up date from the visit date and timeframe (FR-022).
 * Uses clinic-local calendar arithmetic so DST boundaries stay correct.
 */
export function recommendedDateFor(
  visitDate: string,
  timeframeDays: number,
  timezone: string,
): string {
  const anchor = localMinutesToInstant(visitDate, 720, timezone);
  const shifted = new Date(anchor.getTime() + timeframeDays * 24 * 60 * 60 * 1000);
  return localCalendarDate(shifted, timezone);
}

/** Render a stored recommended date as clinic-local YYYY-MM-DD for API responses. */
export function formatRecommendedDate(recommendedDate: Date, timezone: string): string {
  return localCalendarDate(recommendedDate, timezone);
}

/**
 * True when a pending follow-up is inside its reminder lead window (FR-031a).
 * Overdue pending items remain eligible so the first scan after creation still emits.
 */
export function isDueForReminder(
  recommendedDate: string | Date,
  now: Date,
  leadDays: number,
  timezone?: string,
): boolean {
  const zone = timezone ?? 'UTC';
  const target = resolveCalendarDate(recommendedDate, zone);
  const today =
    timezone !== undefined ? localCalendarDate(now, timezone) : utcCalendarDate(now);
  return calendarDaysBetween(today, target) <= leadDays;
}

/** True when the recommended date has passed (FR-027). */
export function isOverdue(
  recommendedDate: string | Date,
  now: Date,
  timezone?: string,
): boolean {
  const zone = timezone ?? 'UTC';
  const target = resolveCalendarDate(recommendedDate, zone);
  const today =
    timezone !== undefined ? localCalendarDate(now, timezone) : utcCalendarDate(now);
  return calendarDaysBetween(today, target) < 0;
}
