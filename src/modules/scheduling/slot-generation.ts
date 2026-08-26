import { instantToLocalHhMm, localMinutesToInstant } from '../../common/time/clinic-time';

export interface SlotWindow {
  readonly startMinute: number;
  readonly endMinute: number;
  readonly slotMinutes: number;
}

export interface BusyInterval {
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export interface GenerateSlotsInput {
  readonly date: string;
  readonly timezone: string;
  readonly windows: readonly SlotWindow[];
  readonly busy: readonly BusyInterval[];
  readonly now: Date;
}

export interface GeneratedSlot {
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly localStart: string;
}

/** Half-open interval intersection: [a,b) overlaps [c,d) iff a < d && c < b. */
function intersects(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/**
 * Pure slot subdivision for a clinic-local calendar date (FR-007 – FR-009).
 * `now` is injected — never read the clock inside.
 */
export function generateSlots(input: GenerateSlotsInput): readonly GeneratedSlot[] {
  const { date, timezone, windows, busy, now } = input;
  const nowMs = now.getTime();
  const slots: GeneratedSlot[] = [];

  for (const window of windows) {
    const { startMinute, endMinute, slotMinutes } = window;
    if (slotMinutes <= 0 || endMinute <= startMinute) {
      continue;
    }
    for (let minute = startMinute; minute + slotMinutes <= endMinute; minute += slotMinutes) {
      const startsAt = localMinutesToInstant(date, minute, timezone);
      const endsAt = localMinutesToInstant(date, minute + slotMinutes, timezone);
      if (startsAt.getTime() <= nowMs) {
        continue;
      }
      const blocked = busy.some((b) => intersects(startsAt, endsAt, b.startsAt, b.endsAt));
      if (blocked) {
        continue;
      }
      slots.push({
        startsAt,
        endsAt,
        localStart: instantToLocalHhMm(startsAt, timezone),
      });
    }
  }

  slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return slots;
}
