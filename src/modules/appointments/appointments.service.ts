import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { AppointmentStatus, Prisma, type Appointment, type Weekday } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { buildPage, toSkipTake, type Page } from '../../common/pagination';
import {
  instantToLocalHhMm,
  localCalendarDate,
  localMinutesToInstant,
  weekdayForLocalDate,
} from '../../common/time/clinic-time';
import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { ForbiddenAccessError } from '../auth/errors';
import { ClinicNotFoundError, UserNotFoundError } from '../clinics/errors';
import { FollowUpLinkService } from '../follow-ups/follow-up-link.service';
import { DoctorDayCache } from '../dashboards/doctor-day-cache';
import { PrismaService } from '../prisma/prisma.service';
import { DoctorNotFoundError } from '../scheduling/errors';
import { generateSlots } from '../scheduling/slot-generation';
import {
  canCancelAppointment,
  canReadAppointment,
  canTransitionStatus,
  type AppointmentScopeSubject,
} from './appointment-access';
import { AppointmentHistoryService } from './appointment-history.service';
import { canMarkNoShow, isPatientCutoffPassed } from './appointment-policy';
import { ACTIVE_STATUSES, assertTransition } from './appointment-transitions';
import { BookingLockService } from './booking-lock.service';
import type { BookAppointmentDto } from './dto/book-appointment.dto';
import type { ListAppointmentsQueryDto } from './dto/list-appointments.query-dto';
import type { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';
import {
  AppointmentNotFoundError,
  CutoffPassedError,
  InvalidTransitionError,
  NoShowTooEarlyError,
  PatientOverlapError,
  RescheduleImmutableFieldsError,
  SlotAlreadyBookedError,
  SlotNotBookableError,
} from './errors';

export interface AppointmentView {
  readonly id: string;
  readonly patientId: string;
  readonly doctorId: string;
  readonly clinicId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly status: AppointmentStatus;
  readonly cancellationReason: string | null;
  readonly timezone: string;
  readonly localStart: string;
}

export type BookAppointmentInput = BookAppointmentDto;
export type ListAppointmentsQuery = ListAppointmentsQueryDto;

function toView(row: Appointment, timezone: string): AppointmentView {
  const date = localCalendarDate(row.startsAt, timezone);
  const hhmm = instantToLocalHhMm(row.startsAt, timezone);
  return {
    id: row.id,
    patientId: row.patientId,
    doctorId: row.doctorId,
    clinicId: row.clinicId,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    status: row.status,
    cancellationReason: row.cancellationReason,
    timezone,
    localStart: `${date} ${hhmm}`,
  };
}

function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function uniqueViolationTargetsDoctorSlot(error: Prisma.PrismaClientKnownRequestError): boolean {
  const meta = error.meta ?? {};
  const constraint = String(meta['constraint'] ?? '');
  if (constraint.includes('appointment_active_doctor_slot_key')) {
    return true;
  }
  const target = meta['target'];
  if (Array.isArray(target)) {
    const fields = target.map(String);
    return fields.includes('doctorId') && fields.includes('startsAt');
  }
  return constraint.length === 0;
}

function uniqueViolationTargetsPatientSlot(error: Prisma.PrismaClientKnownRequestError): boolean {
  const meta = error.meta ?? {};
  const constraint = String(meta['constraint'] ?? '');
  if (constraint.includes('appointment_active_patient_slot_key')) {
    return true;
  }
  const target = meta['target'];
  if (Array.isArray(target)) {
    const fields = target.map(String);
    return fields.includes('patientId') && fields.includes('startsAt');
  }
  return false;
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingLock: BookingLockService,
    private readonly history: AppointmentHistoryService,
    private readonly followUpLink: FollowUpLinkService,
    private readonly dayCache: DoctorDayCache,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  async book(input: BookAppointmentInput, auth: AuthContext): Promise<AppointmentView> {
    const tenantId = requireTenantId(auth);
    const patientId = await this.resolvePatientId(input, auth, tenantId);
    const clinic = await this.requireActiveClinic(input.clinicId, tenantId);
    await this.requireDoctor(input.doctorId, tenantId);

    if (auth.role === 'RECEPTIONIST') {
      const assigned = await this.assignedClinicIdsFor(auth, tenantId);
      if (!assigned.includes(input.clinicId)) {
        throw new ForbiddenAccessError();
      }
    }

    const matched = await this.findBookableSlot(
      tenantId,
      input.doctorId,
      input.clinicId,
      clinic.timezone,
      input.startsAt,
      new Date(),
    );
    if (!matched) {
      await this.throwIfSlotTakenOrUnbookable(tenantId, input.doctorId, input.startsAt, this.prisma);
    }

    const booked = await this.bookingLock.withSlotLock(
      tenantId,
      input.doctorId,
      matched!.startsAt,
      async () =>
        this.prisma.runInTransaction(async (tx) => {
          const rechecked = await this.findBookableSlot(
            tenantId,
            input.doctorId,
            input.clinicId,
            clinic.timezone,
            matched!.startsAt,
            new Date(),
            tx,
          );
          if (!rechecked) {
            await this.throwIfSlotTakenOrUnbookable(
              tenantId,
              input.doctorId,
              matched!.startsAt,
              tx,
            );
          }

          const slot = rechecked!;
          const overlap = await tx.appointment.findFirst({
            where: {
              tenantId,
              patientId,
              status: { in: [...ACTIVE_STATUSES] },
              startsAt: { lt: slot.endsAt },
              endsAt: { gt: slot.startsAt },
            },
            select: { id: true },
          });
          if (overlap) {
            throw new PatientOverlapError();
          }

          try {
            const created = await tx.appointment.create({
              data: {
                tenantId,
                patientId,
                doctorId: input.doctorId,
                clinicId: input.clinicId,
                startsAt: slot.startsAt,
                endsAt: slot.endsAt,
                status: 'SCHEDULED',
                bookedById: auth.userId,
              },
            });

            await this.history.record(tx, {
              tenantId,
              appointmentId: created.id,
              type: 'BOOKED',
              actorId: auth.userId,
              actorRole: auth.role,
              fromStatus: null,
              toStatus: 'SCHEDULED',
              fromStartsAt: null,
              toStartsAt: null,
              reason: null,
            });

            return toView(created, clinic.timezone);
          } catch (error) {
            if (isUniqueViolation(error)) {
              if (uniqueViolationTargetsPatientSlot(error)) {
                throw new PatientOverlapError();
              }
              if (uniqueViolationTargetsDoctorSlot(error)) {
                throw new SlotAlreadyBookedError();
              }
              throw new SlotAlreadyBookedError();
            }
            throw error;
          }
        }),
    );
    await this.dayCache.bump(tenantId, booked.doctorId);
    return booked;
  }

  async list(query: ListAppointmentsQuery, auth: AuthContext): Promise<Page<AppointmentView>> {
    const tenantId = requireTenantId(auth);
    if (
      (auth.role === 'RECEPTIONIST' || auth.role === 'ADMIN') &&
      (query.from === undefined || query.to === undefined)
    ) {
      throw new BadRequestException({
        statusCode: 400,
        message: ['from and to date parameters are required'],
        error: 'VALIDATION_ERROR',
      });
    }

    const assignedClinicIds = await this.assignedClinicIdsFor(auth, tenantId);
    const where = this.buildScopedWhere(query, auth, tenantId, assignedClinicIds);
    const { skip, take } = toSkipTake(query.page, query.pageSize);

    const [rows, total] = await Promise.all([
      this.prisma.appointment.findMany({
        where,
        orderBy: { startsAt: 'asc' },
        skip,
        take,
        include: { clinic: { select: { timezone: true } } },
      }),
      this.prisma.appointment.count({ where }),
    ]);

    return buildPage(
      rows.map((row) => toView(row, row.clinic.timezone)),
      query.page,
      query.pageSize,
      total,
    );
  }

  async getById(appointmentId: string, auth: AuthContext): Promise<AppointmentView> {
    const tenantId = requireTenantId(auth);
    const row = await this.loadScopedAppointment(appointmentId, auth, tenantId, 'read');
    return toView(row, row.clinic.timezone);
  }

  async reschedule(
    appointmentId: string,
    input: RescheduleAppointmentDto,
    auth: AuthContext,
  ): Promise<AppointmentView> {
    const tenantId = requireTenantId(auth);
    if (input.doctorId !== undefined || input.clinicId !== undefined) {
      throw new RescheduleImmutableFieldsError();
    }

    const row = await this.loadScopedAppointment(appointmentId, auth, tenantId, 'cancel');
    this.assertPatientCutoff(row.startsAt, auth);

    if (row.status !== 'SCHEDULED') {
      throw new InvalidTransitionError();
    }

    const matched = await this.findBookableSlot(
      tenantId,
      row.doctorId,
      row.clinicId,
      row.clinic.timezone,
      input.startsAt,
      new Date(),
      this.prisma,
      appointmentId,
    );
    if (!matched) {
      throw new SlotNotBookableError();
    }

    const previousStartsAt = row.startsAt;

    const rescheduled = await this.bookingLock.withSlotLock(
      tenantId,
      row.doctorId,
      matched.startsAt,
      async () =>
        this.prisma.runInTransaction(async (tx) => {
          const rechecked = await this.findBookableSlot(
            tenantId,
            row.doctorId,
            row.clinicId,
            row.clinic.timezone,
            matched.startsAt,
            new Date(),
            tx,
            appointmentId,
          );
          if (!rechecked) {
            throw new SlotAlreadyBookedError();
          }

          const overlap = await tx.appointment.findFirst({
            where: {
              tenantId,
              patientId: row.patientId,
              id: { not: appointmentId },
              status: { in: [...ACTIVE_STATUSES] },
              startsAt: { lt: rechecked.endsAt },
              endsAt: { gt: rechecked.startsAt },
            },
            select: { id: true },
          });
          if (overlap) {
            throw new PatientOverlapError();
          }

          try {
            const updated = await tx.appointment.update({
              where: { id: appointmentId, tenantId },
              data: {
                startsAt: rechecked.startsAt,
                endsAt: rechecked.endsAt,
              },
            });

            await this.history.record(tx, {
              tenantId,
              appointmentId,
              type: 'RESCHEDULED',
              actorId: auth.userId,
              actorRole: auth.role,
              fromStatus: 'SCHEDULED',
              toStatus: 'SCHEDULED',
              fromStartsAt: previousStartsAt,
              toStartsAt: rechecked.startsAt,
              reason: null,
            });

            return toView(updated, row.clinic.timezone);
          } catch (error) {
            if (isUniqueViolation(error)) {
              if (uniqueViolationTargetsPatientSlot(error)) {
                throw new PatientOverlapError();
              }
              throw new SlotAlreadyBookedError();
            }
            throw error;
          }
        }),
    );
    await this.dayCache.bump(tenantId, rescheduled.doctorId);
    return rescheduled;
  }

  async cancel(appointmentId: string, reason: string, auth: AuthContext): Promise<AppointmentView> {
    const tenantId = requireTenantId(auth);
    const row = await this.loadScopedAppointment(appointmentId, auth, tenantId, 'cancel');
    this.assertPatientCutoff(row.startsAt, auth);
    assertTransition(row.status, 'CANCELLED');

    const updated = await this.prisma.runInTransaction(async (tx) => {
      const next = await tx.appointment.update({
        where: { id: appointmentId, tenantId },
        data: {
          status: 'CANCELLED',
          cancellationReason: reason,
        },
      });

      await this.history.record(tx, {
        tenantId,
        appointmentId,
        type: 'CANCELLED',
        actorId: auth.userId,
        actorRole: auth.role,
        fromStatus: row.status,
        toStatus: 'CANCELLED',
        fromStartsAt: null,
        toStartsAt: null,
        reason,
      });

      await this.followUpLink.releaseForCancelledAppointment(tx, appointmentId);

      return next;
    });

    await this.dayCache.bump(tenantId, updated.doctorId);
    return toView(updated, row.clinic.timezone);
  }

  async changeStatus(
    appointmentId: string,
    next: AppointmentStatus,
    auth: AuthContext,
  ): Promise<AppointmentView> {
    const tenantId = requireTenantId(auth);
    const row = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId },
      include: { clinic: { select: { timezone: true } } },
    });
    if (!row) {
      throw new AppointmentNotFoundError();
    }

    const assignedClinicIds = await this.assignedClinicIdsFor(auth, tenantId);
    const subject = this.toSubject(auth, assignedClinicIds);
    const target = {
      patientId: row.patientId,
      doctorId: row.doctorId,
      clinicId: row.clinicId,
    };
    if (!canTransitionStatus(subject, target)) {
      throw new ForbiddenAccessError();
    }

    assertTransition(row.status, next);

    if (next === 'NO_SHOW' && !canMarkNoShow(row.endsAt, new Date())) {
      throw new NoShowTooEarlyError();
    }

    const updated = await this.prisma.runInTransaction(async (tx) => {
      const nextRow = await tx.appointment.update({
        where: { id: appointmentId, tenantId },
        data: { status: next },
      });

      await this.history.record(tx, {
        tenantId,
        appointmentId,
        type: 'STATUS_CHANGED',
        actorId: auth.userId,
        actorRole: auth.role,
        fromStatus: row.status,
        toStatus: next,
        fromStartsAt: null,
        toStartsAt: null,
        reason: null,
      });

      return nextRow;
    });

    await this.dayCache.bump(tenantId, updated.doctorId);
    return toView(updated, row.clinic.timezone);
  }

  private assertPatientCutoff(startsAt: Date, auth: AuthContext): void {
    if (auth.role !== 'PATIENT') {
      return;
    }
    if (
      isPatientCutoffPassed(startsAt, new Date(), this.config.appointmentPatientCancelCutoffMinutes)
    ) {
      throw new CutoffPassedError();
    }
  }

  private toSubject(
    auth: AuthContext,
    assignedClinicIds: readonly string[],
  ): AppointmentScopeSubject {
    return {
      userId: auth.userId,
      role: auth.role,
      assignedClinicIds,
    };
  }

  private async assignedClinicIdsFor(
    auth: AuthContext,
    tenantId: string,
  ): Promise<readonly string[]> {
    if (auth.role !== 'RECEPTIONIST') {
      return [];
    }
    const rows = await this.prisma.receptionistClinicAssignment.findMany({
      where: { tenantId, userId: auth.userId },
      select: { clinicId: true },
      orderBy: { clinicId: 'asc' },
    });
    return rows.map((r) => r.clinicId);
  }

  private async loadScopedAppointment(
    appointmentId: string,
    auth: AuthContext,
    tenantId: string,
    mode: 'read' | 'cancel',
  ): Promise<Appointment & { clinic: { timezone: string } }> {
    const row = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId },
      include: { clinic: { select: { timezone: true } } },
    });
    if (!row) {
      throw new AppointmentNotFoundError();
    }

    const assignedClinicIds = await this.assignedClinicIdsFor(auth, tenantId);
    const subject = this.toSubject(auth, assignedClinicIds);
    const target = {
      patientId: row.patientId,
      doctorId: row.doctorId,
      clinicId: row.clinicId,
    };
    const allowed =
      mode === 'read' ? canReadAppointment(subject, target) : canCancelAppointment(subject, target);
    if (!allowed) {
      throw new AppointmentNotFoundError();
    }
    return row;
  }

  private async resolvePatientId(
    input: BookAppointmentInput,
    auth: AuthContext,
    tenantId: string,
  ): Promise<string> {
    if (auth.role === 'PATIENT') {
      if (input.patientId !== undefined && input.patientId !== auth.userId) {
        throw new ForbiddenAccessError();
      }
      return auth.userId;
    }

    if (auth.role === 'RECEPTIONIST') {
      if (input.patientId === undefined) {
        throw new BadRequestException({
          statusCode: 400,
          message: ['Patient id is required'],
          error: 'VALIDATION_ERROR',
        });
      }
      const patient = await this.prisma.user.findFirst({
        where: { id: input.patientId, tenantId },
        select: { role: true },
      });
      if (!patient || patient.role !== 'PATIENT') {
        throw new UserNotFoundError();
      }
      return input.patientId;
    }

    throw new ForbiddenAccessError();
  }

  private async requireActiveClinic(
    clinicId: string,
    tenantId: string,
  ): Promise<{ id: string; timezone: string }> {
    const clinic = await this.prisma.clinic.findFirst({
      where: { id: clinicId, tenantId, isActive: true },
      select: { id: true, timezone: true },
    });
    if (!clinic) {
      throw new ClinicNotFoundError();
    }
    return clinic;
  }

  private async requireDoctor(doctorId: string, tenantId: string): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id: doctorId, tenantId },
      select: { role: true },
    });
    if (!user || user.role !== 'DOCTOR') {
      throw new DoctorNotFoundError();
    }
  }

  /**
   * When generateSlots omits the requested start, distinguish "already taken"
   * (409, FR-012) from structurally unbookable times (400, FR-014).
   */
  private async throwIfSlotTakenOrUnbookable(
    tenantId: string,
    doctorId: string,
    startsAt: Date,
    db: Prisma.TransactionClient | PrismaService,
  ): Promise<never> {
    const taken = await db.appointment.findFirst({
      where: {
        tenantId,
        doctorId,
        startsAt,
        status: { in: [...ACTIVE_STATUSES] },
      },
      select: { id: true },
    });
    if (taken) {
      throw new SlotAlreadyBookedError();
    }
    throw new SlotNotBookableError();
  }

  private async findBookableSlot(
    tenantId: string,
    doctorId: string,
    clinicId: string,
    timezone: string,
    startsAt: Date,
    now: Date,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
    excludeAppointmentId?: string,
  ): Promise<{ startsAt: Date; endsAt: Date } | null> {
    const date = localCalendarDate(startsAt, timezone);
    const weekday = weekdayForLocalDate(date, timezone) as Weekday;
    const dayStart = localMinutesToInstant(date, 0, timezone);
    const dayEnd = localMinutesToInstant(date, 24 * 60, timezone);

    const [windows, appointments, timeOff] = await Promise.all([
      tx.doctorWorkingWindow.findMany({
        where: { tenantId, doctorId, clinicId, weekday },
        select: { startMinute: true, endMinute: true, slotMinutes: true },
      }),
      tx.appointment.findMany({
        where: {
          tenantId,
          doctorId,
          status: { in: [...ACTIVE_STATUSES] },
          startsAt: { lt: dayEnd },
          endsAt: { gt: dayStart },
          ...(excludeAppointmentId !== undefined ? { id: { not: excludeAppointmentId } } : {}),
        },
        select: { startsAt: true, endsAt: true },
      }),
      tx.doctorTimeOff.findMany({
        where: {
          tenantId,
          doctorId,
          startsAt: { lt: dayEnd },
          endsAt: { gt: dayStart },
        },
        select: { startsAt: true, endsAt: true },
      }),
    ]);

    const busy = [...appointments, ...timeOff];
    const slots = generateSlots({
      date,
      timezone,
      windows,
      busy,
      now,
    });

    const targetMs = startsAt.getTime();
    const match = slots.find((s) => s.startsAt.getTime() === targetMs);
    return match ? { startsAt: match.startsAt, endsAt: match.endsAt } : null;
  }

  private buildScopedWhere(
    query: ListAppointmentsQuery,
    auth: AuthContext,
    tenantId: string,
    assignedClinicIds: readonly string[],
  ): Prisma.AppointmentWhereInput {
    const and: Prisma.AppointmentWhereInput[] = [{ tenantId }];

    switch (auth.role) {
      case 'PATIENT':
        and.push({ patientId: auth.userId });
        break;
      case 'DOCTOR':
        and.push({ doctorId: auth.userId });
        break;
      case 'RECEPTIONIST':
        and.push({ clinicId: { in: [...assignedClinicIds] } });
        break;
      case 'ADMIN':
        break;
      default:
        and.push({ id: { in: [] } });
    }

    if (query.clinicId !== undefined) {
      and.push({ clinicId: query.clinicId });
    }
    if (query.doctorId !== undefined) {
      and.push({ doctorId: query.doctorId });
    }
    if (query.patientId !== undefined) {
      and.push({ patientId: query.patientId });
    }
    if (query.status !== undefined) {
      and.push({ status: query.status });
    }
    if (query.from !== undefined) {
      and.push({ startsAt: { gte: new Date(query.from) } });
    }
    if (query.to !== undefined) {
      and.push({ startsAt: { lte: new Date(query.to) } });
    }

    return { AND: and };
  }
}
