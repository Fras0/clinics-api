import { generateSlots } from '../../src/modules/scheduling/slot-generation';

import { localMinutesToInstant } from '../../src/common/time/clinic-time';

const TZ = 'Africa/Cairo';

const DATE = '2026-09-14';

const morningWindow = {
  startMinute: 540, // 09:00

  endMinute: 720, // 12:00

  slotMinutes: 30,
} as const;

describe('generateSlots (FR-007 – FR-009)', () => {
  it('subdivides a 09:00–12:00 window into six 30-minute starts', () => {
    const slots = generateSlots({
      date: DATE,

      timezone: TZ,

      windows: [morningWindow],

      busy: [],

      now: new Date('2026-09-01T00:00:00.000Z'),
    });

    expect(slots.map((s) => s.localStart)).toEqual([
      '09:00',

      '09:30',

      '10:00',

      '10:30',

      '11:00',

      '11:30',
    ]);

    expect(slots).toHaveLength(6);

    expect(slots[0]?.startsAt.toISOString()).toBe('2026-09-14T06:00:00.000Z');

    expect(slots[0]?.endsAt.toISOString()).toBe('2026-09-14T06:30:00.000Z');
  });

  it('removes only the booked 10:00 slot when that interval is busy', () => {
    const bookedStart = localMinutesToInstant(DATE, 600, TZ); // 10:00

    const bookedEnd = localMinutesToInstant(DATE, 630, TZ); // 10:30

    const slots = generateSlots({
      date: DATE,

      timezone: TZ,

      windows: [morningWindow],

      busy: [{ startsAt: bookedStart, endsAt: bookedEnd }],

      now: new Date('2026-09-01T00:00:00.000Z'),
    });

    expect(slots.map((s) => s.localStart)).toEqual(['09:00', '09:30', '10:30', '11:00', '11:30']);
  });

  it('drops a trailing remainder shorter than slotMinutes', () => {
    // 09:00–10:45 at 30 minutes → 09:00, 09:30, 10:00; 10:30 would end 11:00 > 10:45

    const slots = generateSlots({
      date: DATE,

      timezone: TZ,

      windows: [{ startMinute: 540, endMinute: 645, slotMinutes: 30 }],

      busy: [],

      now: new Date('2026-09-01T00:00:00.000Z'),
    });

    expect(slots.map((s) => s.localStart)).toEqual(['09:00', '09:30', '10:00']);
  });

  it('excludes past starts when now is injected inside the window', () => {
    // now = 10:15 local → drops 09:00, 09:30, 10:00 (startsAt <= now)

    const now = localMinutesToInstant(DATE, 615, TZ);

    const slots = generateSlots({
      date: DATE,

      timezone: TZ,

      windows: [morningWindow],

      busy: [],

      now,
    });

    expect(slots.map((s) => s.localStart)).toEqual(['10:30', '11:00', '11:30']);
  });

  it('returns [] when there are no windows', () => {
    const slots = generateSlots({
      date: DATE,

      timezone: TZ,

      windows: [],

      busy: [],

      now: new Date('2026-09-01T00:00:00.000Z'),
    });

    expect(slots).toEqual([]);
  });

  it('returns [] when the day is fully busy', () => {
    const dayStart = localMinutesToInstant(DATE, 540, TZ);

    const dayEnd = localMinutesToInstant(DATE, 720, TZ);

    const slots = generateSlots({
      date: DATE,

      timezone: TZ,

      windows: [morningWindow],

      busy: [{ startsAt: dayStart, endsAt: dayEnd }],

      now: new Date('2026-09-01T00:00:00.000Z'),
    });

    expect(slots).toEqual([]);
  });
});
