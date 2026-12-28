import { Injectable } from '@nestjs/common';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { localMinutesToInstant, localWeekday } from '../../common/time/clinic-time';
import { ACTIVE_STATUSES } from '../appointments/appointment-transitions';
import { ClinicsService } from '../clinics/clinics.service';
import { PrismaService } from '../prisma/prisma.service';
import { DoctorNotFoundError } from './errors';
import { generateSlots, type GeneratedSlot } from './slot-generation';

export interface AvailableSlotsQuery {
  readonly doctorId: string;
  readonly clinicId: string;
  readonly date: string;
  readonly now?: Date;
}

export interface AvailableSlotsView {
  readonly doctorId: string;
  readonly clinicId: string;
  readonly date: string;
  readonly timezone: string;
  readonly slotMinutes: number;
  readonly slots: readonly {
    readonly startsAt: Date;
    readonly endsAt: Date;
    readonly localStart: string;
  }[];
}

/**
 * On-read availability for a doctor at a clinic on a clinic-local date (FR-007 – FR-010).
 * Shared by the available-slots HTTP surface and booking re-validation via generateSlots.
 */
@Injectable()
export class SlotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clinics: ClinicsService,
  ) {}

  async availableSlots(query: AvailableSlotsQuery, auth: AuthContext): Promise<AvailableSlotsView> {
    const tenantId = requireTenantId(auth);
    await this.requireDoctor(query.doctorId, tenantId);
    const clinic = await this.clinics.requireActive(query.clinicId, auth);
    const now = query.now ?? new Date();
    const weekday = localWeekday(query.date, clinic.timezone);
    const dayStart = localMinutesToInstant(query.date, 0, clinic.timezone);
    const dayEnd = localMinutesToInstant(query.date, 24 * 60, clinic.timezone);

    const [windows, appointments, timeOff] = await Promise.all([
      this.prisma.doctorWorkingWindow.findMany({
        where: {
          tenantId,
          doctorId: query.doctorId,
          clinicId: query.clinicId,
          weekday,
        },
        select: { startMinute: true, endMinute: true, slotMinutes: true },
      }),
      this.prisma.appointment.findMany({
        where: {
          tenantId,
          doctorId: query.doctorId,
          status: { in: [...ACTIVE_STATUSES] },
          startsAt: { lt: dayEnd },
          endsAt: { gt: dayStart },
        },
        select: { startsAt: true, endsAt: true },
      }),
      this.prisma.doctorTimeOff.findMany({
        where: {
          tenantId,
          doctorId: query.doctorId,
          startsAt: { lt: dayEnd },
          endsAt: { gt: dayStart },
        },
        select: { startsAt: true, endsAt: true },
      }),
    ]);

    const slots: readonly GeneratedSlot[] = generateSlots({
      date: query.date,
      timezone: clinic.timezone,
      windows,
      busy: [...appointments, ...timeOff],
      now,
    });

    const slotMinutes = windows[0]?.slotMinutes ?? 0;
    return {
      doctorId: query.doctorId,
      clinicId: query.clinicId,
      date: query.date,
      timezone: clinic.timezone,
      slotMinutes,
      slots: slots.map((s) => ({
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        localStart: s.localStart,
      })),
    };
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
}
