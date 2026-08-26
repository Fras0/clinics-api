import { Injectable } from '@nestjs/common';

import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { ClinicNotFoundError, UserNotFoundError, UserNotReceptionistError } from './errors';

@Injectable()
export class ReceptionistAssignmentsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Replace the full clinic assignment set for a receptionist in one transaction (FR-027).
   */
  async replaceAssignments(
    userId: string,
    clinicIds: readonly string[],
    actor: AuthContext,
  ): Promise<readonly string[]> {
    const uniqueClinicIds = [...new Set(clinicIds)];

    return this.prisma.runInTransaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true },
      });
      if (!user) {
        throw new UserNotFoundError();
      }
      if (user.role !== 'RECEPTIONIST') {
        throw new UserNotReceptionistError();
      }

      if (uniqueClinicIds.length > 0) {
        const clinics = await tx.clinic.findMany({
          where: { id: { in: [...uniqueClinicIds] } },
          select: { id: true },
        });
        if (clinics.length !== uniqueClinicIds.length) {
          throw new ClinicNotFoundError();
        }
      }

      await tx.receptionistClinicAssignment.deleteMany({ where: { userId } });

      if (uniqueClinicIds.length > 0) {
        await tx.receptionistClinicAssignment.createMany({
          data: uniqueClinicIds.map((clinicId) => ({
            userId,
            clinicId,
            assignedById: actor.userId,
          })),
        });
      }

      return uniqueClinicIds;
    });
  }

  async listAssignments(userId: string): Promise<readonly string[]> {
    const rows = await this.prisma.receptionistClinicAssignment.findMany({
      where: { userId },
      select: { clinicId: true },
      orderBy: { clinicId: 'asc' },
    });
    return rows.map((r) => r.clinicId);
  }

  /** Empty unless the actor is a receptionist (FR-027). */
  async assignedClinicIdsFor(auth: AuthContext): Promise<readonly string[]> {
    if (auth.role !== 'RECEPTIONIST') {
      return [];
    }
    return this.listAssignments(auth.userId);
  }
}
