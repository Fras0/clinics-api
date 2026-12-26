import {
  compareCalendarDates,
  inclusiveDayCount,
  isRealCalendarDate,
} from '../../src/modules/dashboards/dashboard-dates';

describe('dashboard calendar dates', () => {
  describe('isRealCalendarDate', () => {
    it('rejects a civil date that does not exist', () => {
      expect(isRealCalendarDate('2026-02-31')).toBe(false);
    });

    it('accepts a real YYYY-MM-DD date', () => {
      expect(isRealCalendarDate('2026-06-02')).toBe(true);
    });

    it('rejects a leap day that is not real and accepts one that is', () => {
      expect(isRealCalendarDate('2023-02-29')).toBe(false);
      expect(isRealCalendarDate('2024-02-29')).toBe(true);
    });

    it('rejects values that are not YYYY-MM-DD', () => {
      expect(isRealCalendarDate('2026-6-02')).toBe(false);
      expect(isRealCalendarDate('06-02-2026')).toBe(false);
      expect(isRealCalendarDate('')).toBe(false);
    });
  });

  describe('inclusiveDayCount', () => {
    it('counts a leap year as 366 days', () => {
      expect(inclusiveDayCount('2024-01-01', '2024-12-31')).toBe(366);
    });

    it('counts 2024-01-01 through 2025-01-01 as 367 days', () => {
      expect(inclusiveDayCount('2024-01-01', '2025-01-01')).toBe(367);
    });

    it('counts a single day as 1', () => {
      expect(inclusiveDayCount('2026-06-02', '2026-06-02')).toBe(1);
    });
  });

  describe('compareCalendarDates', () => {
    it('is negative when the first date is earlier', () => {
      expect(compareCalendarDates('2026-06-01', '2026-06-02')).toBeLessThan(0);
    });

    it('is zero when the dates are equal', () => {
      expect(compareCalendarDates('2026-06-02', '2026-06-02')).toBe(0);
    });

    it('is positive when the first date is later', () => {
      expect(compareCalendarDates('2026-06-03', '2026-06-02')).toBeGreaterThan(0);
    });
  });
});
