import { localMinutesToInstant } from '../../src/common/time/clinic-time';
import {
  availableMinutes,
  orderDoctors,
  rankStartTimes,
  roundPercent,
  type AvailableWindow,
  type DoctorUtilizationRow,
} from '../../src/modules/dashboards/dashboard-utilization';

const DATE = '2026-06-02';

function windowFor(
  partial: Partial<AvailableWindow> & Pick<AvailableWindow, 'clinicId'>,
): AvailableWindow {
  return {
    clinicId: partial.clinicId,
    timezone: partial.timezone ?? 'UTC',
    weekday: partial.weekday ?? 'TUESDAY',
    startMinute: partial.startMinute ?? 540,
    endMinute: partial.endMinute ?? 720,
    slotMinutes: partial.slotMinutes ?? 30,
  };
}

describe('dashboard utilization', () => {
  it('drops time off and the trailing remainder from available minutes', () => {
    const minutes = availableMinutes({
      windows: [windowFor({ clinicId: 'a', startMinute: 540, endMinute: 740, slotMinutes: 30 })],
      timeOff: [
        {
          startsAt: localMinutesToInstant(DATE, 540, 'UTC'),
          endsAt: localMinutesToInstant(DATE, 600, 'UTC'),
        },
      ],
      dates: [DATE],
    });
    expect(minutes).toBe(120);
    expect(roundPercent(90, 120)).toBe(75);
  });

  it('removes a slot when time off covers only part of it', () => {
    const minutes = availableMinutes({
      windows: [windowFor({ clinicId: 'a', startMinute: 540, endMinute: 660, slotMinutes: 30 })],
      timeOff: [
        {
          startsAt: localMinutesToInstant(DATE, 545, 'UTC'),
          endsAt: localMinutesToInstant(DATE, 550, 'UTC'),
        },
      ],
      dates: [DATE],
    });
    expect(minutes).toBe(90);
  });

  it('ignores time off that falls outside the window', () => {
    const minutes = availableMinutes({
      windows: [windowFor({ clinicId: 'a', startMinute: 540, endMinute: 600, slotMinutes: 30 })],
      timeOff: [
        {
          startsAt: localMinutesToInstant(DATE, 600, 'UTC'),
          endsAt: localMinutesToInstant(DATE, 660, 'UTC'),
        },
      ],
      dates: [DATE],
    });
    expect(minutes).toBe(60);
  });

  it('still counts elapsed slots on a past date', () => {
    const minutes = availableMinutes({
      windows: [windowFor({ clinicId: 'a', startMinute: 540, endMinute: 600, slotMinutes: 30 })],
      timeOff: [],
      dates: ['2020-06-02'],
    });
    expect(minutes).toBe(60);
  });

  it('contributes 0 when a local slot cannot be converted', () => {
    const minutes = availableMinutes({
      windows: [
        windowFor({ clinicId: 'a', startMinute: 540, endMinute: 600, slotMinutes: 60 }),
        windowFor({ clinicId: 'a', startMinute: 1500, endMinute: 1560, slotMinutes: 60 }),
      ],
      timeOff: [],
      dates: [DATE],
    });
    expect(minutes).toBe(60);
  });

  it('does not subtract the same time off again when clinic totals are added', () => {
    const off = {
      startsAt: localMinutesToInstant(DATE, 540, 'UTC'),
      endsAt: localMinutesToInstant(DATE, 600, 'UTC'),
    };
    const clinicA = availableMinutes({
      windows: [windowFor({ clinicId: 'a', startMinute: 540, endMinute: 720, slotMinutes: 30 })],
      timeOff: [off],
      dates: [DATE],
    });
    const clinicB = availableMinutes({
      windows: [windowFor({ clinicId: 'b', startMinute: 540, endMinute: 720, slotMinutes: 30 })],
      timeOff: [off],
      dates: [DATE],
    });
    const together = availableMinutes({
      windows: [
        windowFor({ clinicId: 'a', startMinute: 540, endMinute: 720, slotMinutes: 30 }),
        windowFor({ clinicId: 'b', startMinute: 540, endMinute: 720, slotMinutes: 30 }),
      ],
      timeOff: [off],
      dates: [DATE],
    });
    expect(clinicA).toBe(120);
    expect(clinicB).toBe(120);
    expect(clinicA + clinicB).toBe(together);
  });

  it('adds both clinics when they publish the same 180 minutes', () => {
    const minutes = availableMinutes({
      windows: [
        windowFor({ clinicId: 'a', startMinute: 540, endMinute: 720, slotMinutes: 30 }),
        windowFor({ clinicId: 'b', startMinute: 540, endMinute: 720, slotMinutes: 30 }),
      ],
      timeOff: [],
      dates: [DATE],
    });
    expect(minutes).toBe(360);
  });

  it('rounds percents to tenths, half away from zero, and returns null for a zero denominator', () => {
    expect(roundPercent(2, 10)).toBe(20);
    expect(roundPercent(1, 3)).toBe(33.3);
    expect(roundPercent(2, 3)).toBe(66.7);
    expect(roundPercent(0, 0)).toBeNull();
    expect(roundPercent(110, 100)).toBe(110);
  });

  it('ranks start times by count, then time, and keeps at most 10', () => {
    const rows = [
      { time: '10:00', count: 1 },
      { time: '08:00', count: 4 },
      { time: '09:30', count: 4 },
      { time: '09:00', count: 4 },
      ...['11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30'].map((time) => ({
        time,
        count: 1,
      })),
    ];
    const ranked = rankStartTimes(rows);
    expect(ranked).toHaveLength(10);
    expect(ranked.slice(0, 3)).toEqual([
      { time: '08:00', count: 4 },
      { time: '09:00', count: 4 },
      { time: '09:30', count: 4 },
    ]);
    expect(ranked.map((row) => row.time)).not.toContain('14:30');
  });

  it('orders doctors by utilization, then name, then id, with null last', () => {
    const rows: DoctorUtilizationRow[] = [
      {
        doctorId: 'b',
        doctorName: 'Nora',
        bookedMinutes: 30,
        availableMinutes: 0,
        utilization: null,
      },
      {
        doctorId: 'a',
        doctorName: 'Hana',
        bookedMinutes: 50,
        availableMinutes: 100,
        utilization: 50,
      },
      {
        doctorId: 'c',
        doctorName: 'Hana',
        bookedMinutes: 100,
        availableMinutes: 100,
        utilization: 100,
      },
      {
        doctorId: 'd',
        doctorName: 'Omar',
        bookedMinutes: 10,
        availableMinutes: 0,
        utilization: null,
      },
      {
        doctorId: 'e',
        doctorName: 'Hana',
        bookedMinutes: 40,
        availableMinutes: 80,
        utilization: 50,
      },
    ];
    expect(orderDoctors(rows).map((row) => row.doctorId)).toEqual(['c', 'a', 'e', 'b', 'd']);
  });
});
