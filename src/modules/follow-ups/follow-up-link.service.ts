import { Injectable } from '@nestjs/common';
import { FollowUpStatus, Prisma } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ForbiddenAccessError } from '../auth/errors';
import { ReceptionistAssignmentsService } from '../clinics/receptionist-assignments.service';
import { PrismaService } from '../prisma/prisma.service';
import type { LinkFollowUpDto } from './dto/link-follow-up.dto';
import { FollowUpNotificationsService } from './follow-up-notifications.service';
import { canTransition } from './follow-up-transitions';
import {
  FollowUpAppointmentAlreadyLinkedError,
  FollowUpAppointmentPatientMismatchError,
  FollowUpInvalidTransitionError,
  FollowUpNotFoundError,
  FollowUpPatientSubstitutionForbiddenError,
  FollowUpSubstitutionReasonRequiredError,
} from './errors';
import { mapFollowUpView, type FollowUpView } from './follow-ups.service';

function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

const LINK_INCLUDE = {
  patient: { select: { patientProfile: { select: { fullName: true } } } },
  recommendingDoctor: { select: { doctorProfile: { select: { fullName: true } } } },
  clinic: { select: { timezone: true } },
} as const satisfies Prisma.FollowUpInclude;

@Injectable()
export class FollowUpLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: ReceptionistAssignmentsService,
    private readonly notifications: FollowUpNotificationsService,
  ) {}

  async link(
    followUpId: string,
    dto: LinkFollowUpDto,
    auth: AuthContext,
  ): Promise<FollowUpView> {
    const tenantId = requireTenantId(auth);

    const followUp = await this.prisma.followUp.findFirst({
      where: { id: followUpId, tenantId },
      include: LINK_INCLUDE,
    });
    if (!followUp) {
      throw new FollowUpNotFoundError();
    }

    await this.assertCanLink(auth, followUp);

    if (!canTransition(followUp.status, FollowUpStatus.SCHEDULED)) {
      throw new FollowUpInvalidTransitionError();
    }

    const appointment = await this.prisma.appointment.findFirst({
      where: { id: dto.appointmentId, tenantId },
      select: { id: true, patientId: true, doctorId: true },
    });
    if (!appointment) {
      throw new FollowUpNotFoundError();
    }

    if (appointment.patientId !== followUp.patientId) {
      throw new FollowUpAppointmentPatientMismatchError();
    }

    const doctorDiffers = appointment.doctorId !== followUp.recommendingDoctorId;
    let substitutedDoctorReason: string | null = null;

    if (doctorDiffers) {
      if (auth.role === 'PATIENT') {
        throw new FollowUpPatientSubstitutionForbiddenError();
      }
      if (!dto.substitutedDoctorReason?.trim()) {
        throw new FollowUpSubstitutionReasonRequiredError();
      }
      substitutedDoctorReason = dto.substitutedDoctorReason.trim();
    }

    try {
      const updated = await this.prisma.runInTransaction(async (tx) => {
        const row = await tx.followUp.update({
          where: { id: followUp.id },
          data: {
            status: FollowUpStatus.SCHEDULED,
            linkedAppointmentId: appointment.id,
            substitutedDoctorReason,
          },
          include: LINK_INCLUDE,
        });
        await this.notifications.record(tx, {
          followUpId: row.id,
          type: 'SCHEDULED',
        });
        return row;
      });
      return mapFollowUpView(updated, new Date());
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new FollowUpAppointmentAlreadyLinkedError();
      }
      throw error;
    }
  }

  /**
   * Revert a follow-up satisfied by `appointmentId` back to PENDING (FR-029).
   * No-op when the appointment satisfies no follow-up.
   */
  async releaseForCancelledAppointment(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    tenantId?: string,
  ): Promise<void> {
    const linked = await tx.followUp.findFirst({
      where: {
        linkedAppointmentId: appointmentId,
        status: FollowUpStatus.SCHEDULED,
        ...(tenantId !== undefined ? { tenantId } : {}),
      },
      select: { id: true },
    });
    if (!linked) {
      return;
    }

    await tx.followUp.update({
      where: { id: linked.id },
      data: {
        status: FollowUpStatus.PENDING,
        linkedAppointmentId: null,
        substitutedDoctorReason: null,
      },
    });
  }

  private async assertCanLink(
    auth: AuthContext,
    followUp: { patientId: string; clinicId: string },
  ): Promise<void> {
    if (auth.role === 'ADMIN') {
      return;
    }
    if (auth.role === 'PATIENT') {
      if (auth.userId !== followUp.patientId) {
        throw new FollowUpNotFoundError();
      }
      return;
    }
    if (auth.role === 'RECEPTIONIST') {
      const assigned = await this.assignments.assignedClinicIdsFor(auth);
      if (!assigned.includes(followUp.clinicId)) {
        throw new ForbiddenAccessError();
      }
      return;
    }
    throw new ForbiddenAccessError();
  }
}
