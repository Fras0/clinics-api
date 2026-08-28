import {
  isWithinAmendmentWindow,
  isWithinCreationDeadline,
} from '../../src/modules/medical-records/record-window';

const MS_PER_HOUR = 60 * 60 * 1000;

describe('record-window (FR-002a, FR-006)', () => {
  const anchor = new Date('2026-09-14T10:00:00.000Z');
  const hours = 24;

  describe('isWithinCreationDeadline', () => {
    it('is true at the exact deadline boundary', () => {
      const now = new Date(anchor.getTime() + hours * MS_PER_HOUR);
      expect(isWithinCreationDeadline(anchor, now, hours)).toBe(true);
    });

    it('is true just inside the deadline', () => {
      const now = new Date(anchor.getTime() + hours * MS_PER_HOUR - 1);
      expect(isWithinCreationDeadline(anchor, now, hours)).toBe(true);
    });

    it('is false just outside the deadline', () => {
      const now = new Date(anchor.getTime() + hours * MS_PER_HOUR + 1);
      expect(isWithinCreationDeadline(anchor, now, hours)).toBe(false);
    });
  });

  describe('isWithinAmendmentWindow', () => {
    it('is true at the exact window boundary', () => {
      const now = new Date(anchor.getTime() + hours * MS_PER_HOUR);
      expect(isWithinAmendmentWindow(anchor, now, hours)).toBe(true);
    });

    it('is true just inside the window', () => {
      const now = new Date(anchor.getTime() + hours * MS_PER_HOUR - 1);
      expect(isWithinAmendmentWindow(anchor, now, hours)).toBe(true);
    });

    it('is false just outside the window', () => {
      const now = new Date(anchor.getTime() + hours * MS_PER_HOUR + 1);
      expect(isWithinAmendmentWindow(anchor, now, hours)).toBe(false);
    });
  });
});
