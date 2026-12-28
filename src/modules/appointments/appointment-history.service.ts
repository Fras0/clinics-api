import { Injectable } from '@nestjs/common';
import type { AppointmentEventType, AppointmentStatus, Prisma, Role } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { canReadAppointment, type AppointmentScopeSubject } from './appointment-access';
import { AppointmentNotFoundError } from './errors';

export interface NewAppointmentEvent {
  readonly tenantId: string;
  readonly appointmentId: string;
  readonly type: AppointmentEventType;
  readonly actorId: string;
  readonly actorRole: Role;
  readonly fromStatus: AppointmentStatus | null;
  readonly toStatus: AppointmentStatus;
  readonly fromStartsAt: Date | null;
  readonly toStartsAt: Date | null;
  readonly reason: string | null;
}

export interface AppointmentEventView {
  readonly id: string;
  readonly type: AppointmentEventType;
  readonly actorId: string;
  readonly actorRole: Role;
  readonly fromStatus: AppointmentStatus | null;
  readonly toStatus: AppointmentStatus;
  readonly fromStartsAt: Date | null;
  readonly toStartsAt: Date | null;
  readonly reason: string | null;
  readonly occurredAt: Date;
}

/**
 * Append-only appointment history. `record` requires a transaction client so
 * each change and its event commit atomically (FR-028, SC-007).
 */
@Injectable()
export class AppointmentHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async record(tx: Prisma.TransactionClient, entry: NewAppointmentEvent): Promise<void> {
    await tx.appointmentEvent.create({
      data: {
        tenantId: entry.tenantId,
        appointmentId: entry.appointmentId,
        type: entry.type,
        actorId: entry.actorId,
        actorRole: entry.actorRole,
        fromStatus: entry.fromStatus,
        toStatus: entry.toStatus,
        fromStartsAt: entry.fromStartsAt,
        toStartsAt: entry.toStartsAt,
        reason: entry.reason,
      },
    });
  }

  async list(appointmentId: string, auth: AuthContext): Promise<readonly AppointmentEventView[]> {
    const tenantId = requireTenantId(auth);
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId },
      select: { patientId: true, doctorId: true, clinicId: true },
    });
    if (!appointment) {
      throw new AppointmentNotFoundError();
    }

    const assignedClinicIds =
      auth.role === 'RECEPTIONIST'
        ? (
            await this.prisma.receptionistClinicAssignment.findMany({
              where: { tenantId, userId: auth.userId },
              select: { clinicId: true },
              orderBy: { clinicId: 'asc' },
            })
          ).map((r) => r.clinicId)
        : [];
    const subject: AppointmentScopeSubject = {
      userId: auth.userId,
      role: auth.role,
      assignedClinicIds,
    };
    if (!canReadAppointment(subject, appointment)) {
      throw new AppointmentNotFoundError();
    }

    const rows = await this.prisma.appointmentEvent.findMany({
      where: { tenantId, appointmentId },
      orderBy: { occurredAt: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      actorId: row.actorId,
      actorRole: row.actorRole,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      fromStartsAt: row.fromStartsAt,
      toStartsAt: row.toStartsAt,
      reason: row.reason,
      occurredAt: row.occurredAt,
    }));
  }
}
