import {
  canMarkNoShow,
  isPatientCutoffPassed,
  isWithinBookingHorizon,
} from '../../src/modules/appointments/appointment-policy';

describe('appointment-policy (FR-021, FR-023)', () => {
  const now = new Date('2026-08-25T12:00:00.000Z');

  describe('isPatientCutoffPassed', () => {
    const cutoffMinutes = 120;

    it('is false when now is still before startsAt minus cutoff', () => {
      const startsAt = new Date('2026-08-25T15:00:00.000Z'); // 3h ahead
      expect(isPatientCutoffPassed(startsAt, now, cutoffMinutes)).toBe(false);
    });

    it('is true at the exact cutoff boundary', () => {
      const startsAt = new Date('2026-08-25T14:00:00.000Z'); // exactly 120 min ahead
      expect(isPatientCutoffPassed(startsAt, now, cutoffMinutes)).toBe(true);
    });

    it('is true when inside the cutoff window', () => {
      const startsAt = new Date('2026-08-25T12:30:00.000Z');
      expect(isPatientCutoffPassed(startsAt, now, cutoffMinutes)).toBe(true);
    });

    it('is true when the appointment has already started', () => {
      const startsAt = new Date('2026-08-25T11:00:00.000Z');
      expect(isPatientCutoffPassed(startsAt, now, cutoffMinutes)).toBe(true);
    });
  });

  describe('canMarkNoShow', () => {
    it('is false before endsAt', () => {
      const endsAt = new Date('2026-08-25T12:30:00.000Z');
      expect(canMarkNoShow(endsAt, now)).toBe(false);
    });

    it('is true at endsAt', () => {
      const endsAt = new Date('2026-08-25T12:00:00.000Z');
      expect(canMarkNoShow(endsAt, now)).toBe(true);
    });

    it('is true after endsAt', () => {
      const endsAt = new Date('2026-08-25T11:30:00.000Z');
      expect(canMarkNoShow(endsAt, now)).toBe(true);
    });
  });

  describe('isWithinBookingHorizon', () => {
    const horizonDays = 90;

    it('accepts today and the inclusive horizon edge', () => {
      expect(isWithinBookingHorizon(new Date('2026-08-25T23:00:00.000Z'), now, horizonDays)).toBe(
        true,
      );
      expect(isWithinBookingHorizon(new Date('2026-11-23T00:00:00.000Z'), now, horizonDays)).toBe(
        true,
      );
    });

    it('rejects past calendar days and days beyond the horizon', () => {
      expect(isWithinBookingHorizon(new Date('2026-08-24T23:00:00.000Z'), now, horizonDays)).toBe(
        false,
      );
      expect(isWithinBookingHorizon(new Date('2026-11-24T00:00:00.000Z'), now, horizonDays)).toBe(
        false,
      );
    });
  });
});
