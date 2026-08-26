/**
 * Pure appointment timing policy (FR-021, FR-023). No I/O; callers inject `now`.
 */

/** True when the patient online cancel/reschedule window has closed. */
export function isPatientCutoffPassed(startsAt: Date, now: Date, cutoffMinutes: number): boolean {
  return now.getTime() >= startsAt.getTime() - cutoffMinutes * 60_000;
}

/** NO_SHOW is allowed only at or after the appointment end instant (FR-023). */
export function canMarkNoShow(endsAt: Date, now: Date): boolean {
  return now.getTime() >= endsAt.getTime();
}

function utcYyyyMmDd(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

function addUtcCalendarDays(yyyyMmDd: string, days: number): string {
  const instant = new Date(`${yyyyMmDd}T00:00:00.000Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

/**
 * True when `target`'s UTC calendar date is today or within `horizonDays`
 * (inclusive), matching available-slot horizon checks (FR-010).
 */
export function isWithinBookingHorizon(target: Date, now: Date, horizonDays: number): boolean {
  const today = utcYyyyMmDd(now);
  const targetDay = utcYyyyMmDd(target);
  const maxDay = addUtcCalendarDays(today, horizonDays);
  return targetDay >= today && targetDay <= maxDay;
}
