import { localMinutesToInstant, localWeekday } from '../../common/time/clinic-time';

export interface AvailableWindow {
  readonly clinicId: string;
  readonly timezone: string;
  readonly weekday: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly slotMinutes: number;
}

export interface AvailableTimeOff {
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export interface AvailableMinutesInput {
  readonly windows: readonly AvailableWindow[];
  readonly timeOff: readonly AvailableTimeOff[];
  readonly dates: readonly string[];
}

export interface StartTimeCount {
  readonly time: string;
  readonly count: number;
}

export interface DoctorUtilizationRow {
  readonly doctorId: string;
  readonly doctorName: string;
  readonly bookedMinutes: number;
  readonly availableMinutes: number;
  readonly utilization: number | null;
}

function overlapsTimeOff(start: Date, end: Date, timeOff: readonly AvailableTimeOff[]): boolean {
  for (const entry of timeOff) {
    if (start.getTime() < entry.endsAt.getTime() && end.getTime() > entry.startsAt.getTime()) {
      return true;
    }
  }
  return false;
}

/**
 * Whole consultation minutes on the given civil dates, after time-off overlap.
 * A local time that cannot be converted contributes 0. Elapsed slots are kept.
 */
export function availableMinutes(input: AvailableMinutesInput): number {
  let total = 0;
  for (const date of input.dates) {
    for (const window of input.windows) {
      let weekday: string;
      try {
        weekday = localWeekday(date, window.timezone);
      } catch {
        continue;
      }
      if (weekday !== window.weekday) {
        continue;
      }
      if (window.slotMinutes <= 0) {
        continue;
      }
      for (
        let minute = window.startMinute;
        minute + window.slotMinutes <= window.endMinute;
        minute += window.slotMinutes
      ) {
        let start: Date;
        let end: Date;
        try {
          start = localMinutesToInstant(date, minute, window.timezone);
          end = localMinutesToInstant(date, minute + window.slotMinutes, window.timezone);
        } catch {
          continue;
        }
        if (overlapsTimeOff(start, end, input.timeOff)) {
          continue;
        }
        total += window.slotMinutes;
      }
    }
  }
  return total;
}

/** Tenths of a percent. `null` when the denominator is 0. Half away from zero for positive inputs. */
export function roundPercent(numerator: number, denominator: number): number | null {
  if (denominator === 0) {
    return null;
  }
  return Math.round((numerator * 1000) / denominator) / 10;
}

/** Count descending, time ascending, length at most 10. A tie does not add an eleventh row. */
export function rankStartTimes(rows: readonly StartTimeCount[]): StartTimeCount[] {
  return [...rows]
    .sort((a, b) => {
      if (a.count !== b.count) {
        return b.count - a.count;
      }
      if (a.time === b.time) {
        return 0;
      }
      return a.time < b.time ? -1 : 1;
    })
    .slice(0, 10);
}

/** Utilization descending, `null` last, then name, then id. */
export function orderDoctors(rows: readonly DoctorUtilizationRow[]): DoctorUtilizationRow[] {
  return [...rows].sort((a, b) => {
    const aMissing = a.utilization === null;
    const bMissing = b.utilization === null;
    if (aMissing !== bMissing) {
      return aMissing ? 1 : -1;
    }
    if (!aMissing && !bMissing && a.utilization !== b.utilization) {
      return (b.utilization ?? 0) - (a.utilization ?? 0);
    }
    if (a.doctorName !== b.doctorName) {
      return a.doctorName < b.doctorName ? -1 : 1;
    }
    if (a.doctorId === b.doctorId) {
      return 0;
    }
    return a.doctorId < b.doctorId ? -1 : 1;
  });
}
