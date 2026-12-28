import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { FollowUpStatus, Prisma, type FollowUp } from '@prisma/client';
import { I18nService } from 'nestjs-i18n';

import { ClinicalAuditContext } from '../../common/audit/clinical-audit-context';
import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { buildPage, toSkipTake, type Page } from '../../common/pagination';
import { localCalendarDate } from '../../common/time/clinic-time';
import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { ForbiddenAccessError } from '../auth/errors';
import { ReceptionistAssignmentsService } from '../clinics/receptionist-assignments.service';
import { PrismaService } from '../prisma/prisma.service';
import type { DismissFollowUpDto } from './dto/dismiss-follow-up.dto';
import type { FlagFollowUpDto } from './dto/flag-follow-up.dto';
import type { PendingFollowUpsQueryDto } from './dto/pending-follow-ups.query-dto';
import { FollowUpNotificationsService } from './follow-up-notifications.service';
import { isOverdue, recommendedDateFor } from './follow-up-schedule';
import { canTransition } from './follow-up-transitions';
import {
  FollowUpAlreadyOpenError,
  FollowUpInvalidTransitionError,
  FollowUpNotFoundError,
  FollowUpRecordNotFoundError,
} from './errors';

export interface FollowUpView {
  readonly id: string;
  readonly recordId: string;
  readonly patient: { readonly id: string; readonly fullName: string };
  readonly recommendingDoctor: { readonly id: string; readonly fullName: string };
  readonly clinicId: string;
  readonly timeframeDays: number;
  readonly recommendedDate: string;
  readonly reason: string;
  readonly status: FollowUpStatus;
  readonly overdue: boolean;
  readonly linkedAppointmentId: string | null;
  readonly createdAt: Date;
  readonly dismissalReason?: string | null;
}

type FollowUpWithProfiles = FollowUp & {
  patient: { patientProfile: { fullName: string } | null };
  recommendingDoctor: { doctorProfile: { fullName: string } | null };
  clinic: { timezone: string };
};

const FOLLOW_UP_INCLUDE = {
  patient: { select: { patientProfile: { select: { fullName: true } } } },
  recommendingDoctor: { select: { doctorProfile: { select: { fullName: true } } } },
  clinic: { select: { timezone: true } },
} as const satisfies Prisma.FollowUpInclude;

function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export function mapFollowUpView(row: FollowUpWithProfiles, now: Date): FollowUpView {
  const timezone = row.clinic.timezone;
  const recommendedDate = localCalendarDate(row.recommendedDate, timezone);
  const base: FollowUpView = {
    id: row.id,
    recordId: row.recordId,
    patient: {
      id: row.patientId,
      fullName: row.patient.patientProfile?.fullName ?? '',
    },
    recommendingDoctor: {
      id: row.recommendingDoctorId,
      fullName: row.recommendingDoctor.doctorProfile?.fullName ?? '',
    },
    clinicId: row.clinicId,
    timeframeDays: row.timeframeDays,
    recommendedDate,
    reason: row.reason,
    status: row.status,
    overdue: row.status === FollowUpStatus.PENDING && isOverdue(recommendedDate, now),
    linkedAppointmentId: row.linkedAppointmentId,
    createdAt: row.createdAt,
  };
  if (row.status === FollowUpStatus.CANCELLED) {
    return { ...base, dismissalReason: row.dismissalReason };
  }
  return base;
}

@Injectable()
export class FollowUpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: ReceptionistAssignmentsService,
    private readonly notifications: FollowUpNotificationsService,
    private readonly i18n: I18nService,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
    private readonly auditContext: ClinicalAuditContext,
  ) {}

  async flag(recordId: string, dto: FlagFollowUpDto, auth: AuthContext): Promise<FollowUpView> {
    const tenantId = requireTenantId(auth);

    if (auth.role !== 'DOCTOR') {
      throw new ForbiddenAccessError();
    }

    if (dto.timeframeDays > this.config.appointmentBookingHorizonDays) {
      const message = String(
        await this.i18n.translate('validation.followUps.timeframe_beyond_horizon'),
      );
      throw new BadRequestException({
        statusCode: 400,
        message: [message],
        error: 'VALIDATION_ERROR',
      });
    }

    const record = await this.prisma.medicalRecord.findFirst({
      where: { id: recordId, tenantId },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        clinicId: true,
        appointment: { select: { startsAt: true } },
        clinic: { select: { timezone: true } },
      },
    });
    if (!record) {
      throw new FollowUpRecordNotFoundError();
    }
    if (record.doctorId !== auth.userId) {
      throw new ForbiddenAccessError();
    }

    const visitDate = localCalendarDate(record.appointment.startsAt, record.clinic.timezone);
    const recommendedDateStr = recommendedDateFor(
      visitDate,
      dto.timeframeDays,
      record.clinic.timezone,
    );
    const recommendedDate = new Date(`${recommendedDateStr}T00:00:00.000Z`);

    try {
      const created = await this.prisma.runInTransaction(async (tx) => {
        const row = await tx.followUp.create({
          data: {
            tenantId,
            recordId: record.id,
            patientId: record.patientId,
            recommendingDoctorId: record.doctorId,
            clinicId: record.clinicId,
            timeframeDays: dto.timeframeDays,
            recommendedDate,
            reason: dto.reason,
          },
          include: FOLLOW_UP_INCLUDE,
        });
        await this.notifications.record(tx, {
          followUpId: row.id,
          type: 'CREATED',
        });
        return row;
      });
      return mapFollowUpView(created, new Date());
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new FollowUpAlreadyOpenError();
      }
      throw error;
    }
  }

  async listPending(
    query: PendingFollowUpsQueryDto,
    auth: AuthContext,
  ): Promise<Page<FollowUpView>> {
    const tenantId = requireTenantId(auth);

    if (auth.role === 'PATIENT') {
      throw new ForbiddenAccessError();
    }

    const now = new Date();
    const where = await this.pendingWhereFor(auth, tenantId, query.clinicId);
    const { skip, take } = toSkipTake(query.page, query.pageSize);

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.followUp.findMany({
        where,
        include: FOLLOW_UP_INCLUDE,
        orderBy: { recommendedDate: 'asc' },
        skip,
        take,
      }),
      this.prisma.followUp.count({ where }),
    ]);

    return buildPage(
      rows.map((row) => mapFollowUpView(row, now)),
      query.page,
      query.pageSize,
      total,
    );
  }

  async getById(followUpId: string, auth: AuthContext): Promise<FollowUpView> {
    const tenantId = requireTenantId(auth);

    const row = await this.prisma.followUp.findFirst({
      where: { id: followUpId, tenantId },
      include: FOLLOW_UP_INCLUDE,
    });
    if (!row || !(await this.canReadFollowUp(auth, row))) {
      throw new FollowUpNotFoundError();
    }

    this.auditContext.setSubjectPatient(row.patientId);
    return mapFollowUpView(row, new Date());
  }

  async dismiss(
    followUpId: string,
    dto: DismissFollowUpDto,
    auth: AuthContext,
  ): Promise<FollowUpView> {
    const tenantId = requireTenantId(auth);

    const existing = await this.prisma.followUp.findFirst({
      where: { id: followUpId, tenantId },
      include: FOLLOW_UP_INCLUDE,
    });
    if (!existing) {
      throw new FollowUpNotFoundError();
    }

    if (auth.role === 'RECEPTIONIST' || auth.role === 'PATIENT') {
      throw new ForbiddenAccessError();
    }
    if (auth.role === 'DOCTOR' && auth.userId !== existing.recommendingDoctorId) {
      throw new ForbiddenAccessError();
    }
    if (auth.role !== 'DOCTOR' && auth.role !== 'ADMIN') {
      throw new ForbiddenAccessError();
    }

    if (!canTransition(existing.status, FollowUpStatus.CANCELLED)) {
      throw new FollowUpInvalidTransitionError();
    }

    const updated = await this.prisma.runInTransaction(async (tx) => {
      const row = await tx.followUp.update({
        where: { id: existing.id },
        data: {
          status: FollowUpStatus.CANCELLED,
          dismissalReason: dto.reason,
          dismissedById: auth.userId,
          linkedAppointmentId: null,
          substitutedDoctorReason: null,
        },
        include: FOLLOW_UP_INCLUDE,
      });
      await this.notifications.record(tx, {
        followUpId: row.id,
        type: 'CANCELLED',
      });
      return row;
    });

    return mapFollowUpView(updated, new Date());
  }

  private async pendingWhereFor(
    auth: AuthContext,
    tenantId: string,
    clinicId?: string,
  ): Promise<Prisma.FollowUpWhereInput> {
    const base: Prisma.FollowUpWhereInput = { tenantId, status: FollowUpStatus.PENDING };

    switch (auth.role) {
      case 'ADMIN':
        return clinicId ? { ...base, clinicId } : base;
      case 'RECEPTIONIST': {
        const assigned = await this.assignments.assignedClinicIdsFor(auth);
        if (assigned.length === 0) {
          return { ...base, clinicId: { in: [] } };
        }
        if (clinicId && !assigned.includes(clinicId)) {
          return { ...base, clinicId: { in: [] } };
        }
        return clinicId ? { ...base, clinicId } : { ...base, clinicId: { in: [...assigned] } };
      }
      case 'DOCTOR':
        return { ...base, recommendingDoctorId: auth.userId };
      default:
        throw new ForbiddenAccessError();
    }
  }

  private async canReadFollowUp(auth: AuthContext, row: FollowUp): Promise<boolean> {
    if (auth.role === 'ADMIN') {
      return true;
    }
    if (auth.role === 'PATIENT') {
      return auth.userId === row.patientId;
    }
    if (auth.role === 'DOCTOR') {
      return auth.userId === row.recommendingDoctorId;
    }
    if (auth.role === 'RECEPTIONIST') {
      const assigned = await this.assignments.assignedClinicIdsFor(auth);
      return assigned.includes(row.clinicId);
    }
    return false;
  }
}
