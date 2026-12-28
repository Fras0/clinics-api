import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type AppointmentStatus } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { localMinutesToInstant } from '../../common/time/clinic-time';
import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import {
  assembleDoctorDay,
  type DashboardAppointmentStatus,
  type DoctorDayAppointmentInput,
  type DoctorDayClinicInput,
  type DoctorDayView,
  type DoctorDayWindowInput,
} from './dashboard-day';
import { DoctorDayCache, type DoctorDayScope } from './doctor-day-cache';
import type { DoctorDayQueryDto } from './dto/doctor-day.query-dto';

const HOUR_MS = 60 * 60 * 1000;
const CHARTABLE: AppointmentStatus[] = ['IN_PROGRESS', 'COMPLETED'];

const appointmentInclude = {
  clinic: { select: { id: true, name: true, timezone: true, isActive: true } },
  patient: { select: { patientProfile: { select: { fullName: true } } } },
  medicalRecord: { select: { id: true } },
} satisfies Prisma.AppointmentInclude;

type LoadedAppointment = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

function asDashboardStatus(status: AppointmentStatus): DashboardAppointmentStatus {
  return status;
}

@Injectable()
export class DoctorDayService {
  private readonly logger = new Logger(DoctorDayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: DoctorDayCache,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  async getDay(auth: AuthContext, query: DoctorDayQueryDto, now: Date): Promise<DoctorDayView> {
    const tenantId = requireTenantId(auth);
    const doctorId = auth.userId;
    const scope: DoctorDayScope = query.date === undefined ? 'today' : `date:${query.date}`;
    const cached = await this.cache.read(tenantId, doctorId, scope);
    if (cached) {
      return cached;
    }
    const view = await this.calculate(tenantId, doctorId, query.date, now);
    try {
      await this.cache.write(tenantId, doctorId, scope, view);
    } catch (error) {
      this.logger.warn(
        `Doctor day cache write failed for ${doctorId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return view;
  }

  private async calculate(
    tenantId: string,
    doctorId: string,
    requestedDate: string | undefined,
    now: Date,
  ): Promise<DoctorDayView> {
    const { earliest, latest } = this.pad(requestedDate, now);
    const deadlineHours = this.config.medicalRecordCreationDeadlineHours;
    const cutoff = new Date(now.getTime() - deadlineHours * HOUR_MS);

    const [windows, padRows, stillOpenRows] = await Promise.all([
      this.prisma.doctorWorkingWindow.findMany({
        where: { tenantId, doctorId },
        include: {
          clinic: { select: { id: true, name: true, timezone: true, isActive: true } },
        },
      }),
      this.prisma.appointment.findMany({
        where: { tenantId, doctorId, startsAt: { gte: earliest, lt: latest } },
        include: appointmentInclude,
      }),
      this.prisma.appointment.findMany({
        where: {
          tenantId,
          doctorId,
          status: { in: CHARTABLE },
          medicalRecord: { is: null },
          endsAt: { gte: cutoff },
        },
        include: appointmentInclude,
      }),
    ]);

    const loaded = new Map<string, LoadedAppointment>();
    for (const row of padRows) {
      loaded.set(row.id, row);
    }
    for (const row of stillOpenRows) {
      if (!loaded.has(row.id)) {
        loaded.set(row.id, row);
      }
    }
    const loadedIds = [...loaded.keys()];
    const pastDeadlineCount = await this.prisma.appointment.count({
      where: {
        tenantId,
        doctorId,
        status: { in: CHARTABLE },
        medicalRecord: { is: null },
        endsAt: { lt: cutoff },
        ...(loadedIds.length > 0 ? { id: { notIn: loadedIds } } : {}),
      },
    });

    const clinics = new Map<string, DoctorDayClinicInput>();
    const windowInputs: DoctorDayWindowInput[] = windows.map((window) => {
      clinics.set(window.clinic.id, {
        clinicId: window.clinic.id,
        clinicName: window.clinic.name,
        timezone: window.clinic.timezone,
        isActive: window.clinic.isActive,
      });
      return {
        clinicId: window.clinicId,
        weekday: window.weekday,
        startMinute: window.startMinute,
        endMinute: window.endMinute,
        slotMinutes: window.slotMinutes,
      };
    });

    const appointments: DoctorDayAppointmentInput[] = [];
    for (const row of loaded.values()) {
      clinics.set(row.clinic.id, {
        clinicId: row.clinic.id,
        clinicName: row.clinic.name,
        timezone: row.clinic.timezone,
        isActive: row.clinic.isActive,
      });
      const patientName = row.patient.patientProfile?.fullName;
      if (patientName === undefined) {
        this.logger.error(`Patient profile missing for appointment ${row.id}`);
        throw new Error(`Patient profile missing for appointment ${row.id}`);
      }
      appointments.push({
        id: row.id,
        patientId: row.patientId,
        patientName,
        clinicId: row.clinicId,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        status: asDashboardStatus(row.status),
        hasClinicalRecord: row.medicalRecord !== null,
      });
    }

    return assembleDoctorDay({
      clinics: [...clinics.values()],
      windows: windowInputs,
      appointments,
      pastDeadlineCount,
      now,
      ...(requestedDate !== undefined ? { requestedDate } : {}),
      deadlineHours,
    });
  }

  private pad(requestedDate: string | undefined, now: Date): { earliest: Date; latest: Date } {
    if (requestedDate === undefined) {
      return {
        earliest: new Date(now.getTime() - 48 * HOUR_MS),
        latest: new Date(now.getTime() + 48 * HOUR_MS),
      };
    }
    const start = localMinutesToInstant(requestedDate, 0, 'UTC');
    const endExclusive = new Date(start.getTime() + 24 * HOUR_MS);
    return {
      earliest: new Date(start.getTime() - 14 * HOUR_MS),
      latest: new Date(endExclusive.getTime() + 14 * HOUR_MS),
    };
  }
}
