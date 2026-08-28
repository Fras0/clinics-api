import {
  isDueForReminder,
  isOverdue,
  recommendedDateFor,
} from '../../src/modules/follow-ups/follow-up-schedule';

const TIMEZONE = 'Africa/Cairo';

describe('follow-up-schedule (FR-022, FR-027, FR-031a)', () => {
  describe('recommendedDateFor', () => {
    it('adds timeframe days in clinic-local calendar arithmetic', () => {
      expect(recommendedDateFor('2026-09-14', 14, TIMEZONE)).toBe('2026-09-28');
      expect(recommendedDateFor('2026-09-14', 7, TIMEZONE)).toBe('2026-09-21');
    });
  });

  describe('isDueForReminder', () => {
    const recommended = '2026-09-10';
    const leadDays = 7;

    it('is true exactly at the lead-time boundary', () => {
      const now = new Date('2026-09-03T09:00:00.000Z');
      expect(isDueForReminder(recommended, now, leadDays, TIMEZONE)).toBe(true);
    });

    it('is true inside the lead window and false before it opens', () => {
      expect(
        isDueForReminder(recommended, new Date('2026-09-04T09:00:00.000Z'), leadDays, TIMEZONE),
      ).toBe(true);
      expect(
        isDueForReminder(recommended, new Date('2026-09-02T09:00:00.000Z'), leadDays, TIMEZONE),
      ).toBe(false);
    });

    it('remains true when overdue (first scan after creation)', () => {
      expect(
        isDueForReminder(recommended, new Date('2026-09-15T09:00:00.000Z'), leadDays, TIMEZONE),
      ).toBe(true);
    });
  });

  describe('isOverdue', () => {
    it('is false on the recommended date and true after it', () => {
      const recommended = '2026-09-10';
      expect(isOverdue(recommended, new Date('2026-09-10T09:00:00.000Z'), TIMEZONE)).toBe(false);
      expect(isOverdue(recommended, new Date('2026-09-11T09:00:00.000Z'), TIMEZONE)).toBe(true);
      expect(isOverdue(recommended, new Date('2026-09-09T09:00:00.000Z'), TIMEZONE)).toBe(false);
    });
  });
});
