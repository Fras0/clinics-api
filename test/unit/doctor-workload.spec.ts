import {
  assertDoctorUpdateAllowed,
  currentIsoWeekUtcRange,
} from '../../src/modules/doctors/doctor-workload';
import { DoctorUpdateForbiddenError } from '../../src/modules/doctors/errors';

describe('Doctor workload & self-edit authorization helpers (unit)', () => {
  it('computes Monday 00:00:00.000Z to next Monday 00:00:00.000Z for ISO UTC weeks', () => {
    // Wednesday 2026-12-30T15:30:00Z -> Monday 2026-12-28T00:00:00.000Z to 2027-01-04T00:00:00.000Z
    const midWeek = currentIsoWeekUtcRange(new Date('2026-12-30T15:30:00.000Z'));
    expect(midWeek.start.toISOString()).toBe('2026-12-28T00:00:00.000Z');
    expect(midWeek.endExclusive.toISOString()).toBe('2027-01-04T00:00:00.000Z');

    // Sunday 2027-01-03T23:59:59Z stays in the same Monday-Sunday week
    const sunday = currentIsoWeekUtcRange(new Date('2027-01-03T23:59:59.000Z'));
    expect(sunday.start.toISOString()).toBe('2026-12-28T00:00:00.000Z');
    expect(sunday.endExclusive.toISOString()).toBe('2027-01-04T00:00:00.000Z');
  });

  it('allows ADMIN to edit any doctor and any field', () => {
    expect(() =>
      assertDoctorUpdateAllowed(
        { role: 'ADMIN', userId: 'admin-1' },
        'doc-1',
        { firstName: 'Sara', lastName: 'Ali', specialty: 'Sports', bio: 'Updated' },
      ),
    ).not.toThrow();
  });

  it('allows self DOCTOR to edit only phone, bio, and status', () => {
    expect(() =>
      assertDoctorUpdateAllowed(
        { role: 'DOCTOR', userId: 'doc-1' },
        'doc-1',
        { phone: '+966500000001', bio: 'Updated bio', status: 'ON_LEAVE' },
      ),
    ).not.toThrow();

    // Non-self doctor -> forbidden
    expect(() =>
      assertDoctorUpdateAllowed(
        { role: 'DOCTOR', userId: 'doc-1' },
        'doc-2',
        { bio: 'Attempted edit' },
      ),
    ).toThrow(DoctorUpdateForbiddenError);

    // Restricted fields -> forbidden
    expect(() =>
      assertDoctorUpdateAllowed(
        { role: 'DOCTOR', userId: 'doc-1' },
        'doc-1',
        { specialty: 'Neurology' },
      ),
    ).toThrow(DoctorUpdateForbiddenError);

    expect(() =>
      assertDoctorUpdateAllowed(
        { role: 'DOCTOR', userId: 'doc-1' },
        'doc-1',
        { firstName: 'Renamed' },
      ),
    ).toThrow(DoctorUpdateForbiddenError);
  });
});
