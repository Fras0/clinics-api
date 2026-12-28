import { isTreatingDoctor } from '../../src/common/access/treating-doctor';

describe('isTreatingDoctor (unit)', () => {
  const tenantId = '33333333-3333-4333-8333-333333333333';
  const doctorId = '11111111-1111-4111-8111-111111111111';
  const patientId = '22222222-2222-4222-8222-222222222222';

  function dbWith(row: { id: string } | null) {
    return {
      appointment: {
        findFirst: jest.fn().mockResolvedValue(row),
      },
    };
  }

  it('returns true when a non-cancelled appointment pairs the doctor and patient in the same tenant', async () => {
    const db = dbWith({ id: 'appt-1' });
    await expect(isTreatingDoctor(db, tenantId, doctorId, patientId)).resolves.toBe(true);
    expect(db.appointment.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId,
        doctorId,
        patientId,
        status: { not: 'CANCELLED' },
      },
      select: { id: true },
    });
  });

  it('returns false when only cancelled appointments exist', async () => {
    const db = dbWith(null);
    await expect(isTreatingDoctor(db, tenantId, doctorId, patientId)).resolves.toBe(false);
    expect(db.appointment.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId,
        doctorId,
        patientId,
        status: { not: 'CANCELLED' },
      },
      select: { id: true },
    });
  });

  it('returns false when no appointment exists for that tenant', async () => {
    const db = dbWith(null);
    const otherTenantId = '44444444-4444-4444-8444-444444444444';
    await expect(isTreatingDoctor(db, otherTenantId, doctorId, patientId)).resolves.toBe(false);
    expect(db.appointment.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: otherTenantId,
        doctorId,
        patientId,
        status: { not: 'CANCELLED' },
      },
      select: { id: true },
    });
  });

  it('does not import Nest', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync('src/common/access/treating-doctor.ts', 'utf8'),
    );
    expect(source).not.toMatch(/@nestjs\//);
  });
});
