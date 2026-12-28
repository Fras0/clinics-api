export interface TreatingDoctorDb {
  appointment: {
    findFirst(args: {
      where: {
        tenantId: string;
        doctorId: string;
        patientId: string;
        status: { not: 'CANCELLED' };
      };
      select: { id: true };
    }): Promise<{ id: string } | null>;
  };
}

/**
 * True when a non-cancelled appointment pairs that doctor with that patient
 * within the same tenant. Scheduled, in-progress, completed, and no-show
 * appointments count.
 */
export async function isTreatingDoctor(
  db: TreatingDoctorDb,
  tenantId: string,
  doctorId: string,
  patientId: string,
): Promise<boolean> {
  const pairing = await db.appointment.findFirst({
    where: {
      tenantId,
      doctorId,
      patientId,
      status: { not: 'CANCELLED' },
    },
    select: { id: true },
  });
  return pairing !== null;
}
