import { isTreatingDoctor } from '../../src/common/access/treating-doctor';

describe('isTreatingDoctor (unit)', () => {
  const doctorId = '11111111-1111-4111-8111-111111111111';
  const patientId = '22222222-2222-4222-8222-222222222222';

  function dbWith(row: { id: string } | null) {
    return {
      appointment: {
        findFirst: jest.fn().mockResolvedValue(row),
      },
    };
  }

  it('returns true when a non-cancelled appointment pairs the doctor and patient', async () => {
    const db = dbWith({ id: 'appt-1' });
    await expect(isTreatingDoctor(db, doctorId, patientId)).resolves.toBe(true);
    expect(db.appointment.findFirst).toHaveBeenCalledWith({
      where: {
        doctorId,
        patientId,
        status: { not: 'CANCELLED' },
      },
      select: { id: true },
    });
  });

  it('returns false when only cancelled appointments exist', async () => {
    const db = dbWith(null);
    await expect(isTreatingDoctor(db, doctorId, patientId)).resolves.toBe(false);
  });

  it('returns false when no appointment exists', async () => {
    const db = dbWith(null);
    await expect(isTreatingDoctor(db, doctorId, patientId)).resolves.toBe(false);
  });

  it('does not import Nest', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync('src/common/access/treating-doctor.ts', 'utf8'),
    );
    expect(source).not.toMatch(/@nestjs\//);
  });
});
