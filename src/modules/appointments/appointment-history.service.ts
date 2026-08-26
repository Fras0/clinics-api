import { Injectable } from '@nestjs/common';
import type { AppointmentEventType, AppointmentStatus, Prisma, Role } from '@prisma/client';

import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { canReadAppointment, type AppointmentScopeSubject } from './appointment-access';
import { AppointmentNotFoundError } from './errors';
import { ReceptionistAssignmentsService } from '../clinics/receptionist-assignments.service';

export interface NewAppointmentEvent {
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: ReceptionistAssignmentsService,
  ) {}

  async record(tx: Prisma.TransactionClient, entry: NewAppointmentEvent): Promise<void> {
    await tx.appointmentEvent.create({
      data: {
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
    const appointment = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: { patientId: true, doctorId: true, clinicId: true },
    });
    if (!appointment) {
      throw new AppointmentNotFoundError();
    }

    const assignedClinicIds = await this.assignments.assignedClinicIdsFor(auth);
    const subject: AppointmentScopeSubject = {
      userId: auth.userId,
      role: auth.role,
      assignedClinicIds,
    };
    if (!canReadAppointment(subject, appointment)) {
      throw new AppointmentNotFoundError();
    }

    const rows = await this.prisma.appointmentEvent.findMany({
      where: { appointmentId },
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
