import {
  instantToLocalHhMm,
  isValidTimezone,
  localCalendarDate,
  localMinutesToInstant,
} from '../../src/common/time/clinic-time';

describe('clinic-time (FR-031)', () => {
  describe('isValidTimezone', () => {
    it('accepts known IANA zones', () => {
      expect(isValidTimezone('Africa/Cairo')).toBe(true);
      expect(isValidTimezone('America/New_York')).toBe(true);
      expect(isValidTimezone('UTC')).toBe(true);
    });

    it('rejects unknown identifiers', () => {
      expect(isValidTimezone('Not/AZone')).toBe(false);
      expect(isValidTimezone('')).toBe(false);
      expect(isValidTimezone('GMT+2')).toBe(false);
    });
  });

  describe('localMinutesToInstant / instantToLocalHhMm round-trip', () => {
    it('maps 09:00 Africa/Cairo to the correct UTC instant', () => {
      // Africa/Cairo observes permanent UTC+3 (Egypt Standard Time since 2023)
      const instant = localMinutesToInstant('2026-09-14', 540, 'Africa/Cairo');
      expect(instant.toISOString()).toBe('2026-09-14T06:00:00.000Z');
      expect(instantToLocalHhMm(instant, 'Africa/Cairo')).toBe('09:00');
    });

    it('resolves Monday 09:00 correctly on both sides of a DST transition', () => {
      // America/New_York: DST ends 2025-11-02 02:00 local (fall back).
      // Before the transition (2025-10-27 is still EDT, UTC-4):
      const before = localMinutesToInstant('2025-10-27', 540, 'America/New_York');
      expect(before.toISOString()).toBe('2025-10-27T13:00:00.000Z');
      expect(instantToLocalHhMm(before, 'America/New_York')).toBe('09:00');

      // After the transition (2025-11-03 is EST, UTC-5):
      const after = localMinutesToInstant('2025-11-03', 540, 'America/New_York');
      expect(after.toISOString()).toBe('2025-11-03T14:00:00.000Z');
      expect(instantToLocalHhMm(after, 'America/New_York')).toBe('09:00');
    });
  });

  describe('localCalendarDate', () => {
    it('returns the clinic-local YYYY-MM-DD for a UTC instant', () => {
      // 2026-09-14T21:00Z is already 2026-09-15 00:00 in Africa/Cairo (UTC+3)
      const instant = new Date('2026-09-14T21:00:00.000Z');
      expect(localCalendarDate(instant, 'Africa/Cairo')).toBe('2026-09-15');
      expect(localCalendarDate(instant, 'UTC')).toBe('2026-09-14');
    });
  });
});
