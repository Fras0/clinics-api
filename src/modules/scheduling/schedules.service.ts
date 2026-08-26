import { Injectable, NotFoundException } from '@nestjs/common';
import type { DoctorTimeOff, DoctorWorkingWindow, Weekday } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { ClinicNotFoundError } from '../clinics/errors';
import type { CreateTimeOffDto } from './dto/create-time-off.dto';
import type { CreateWindowDto } from './dto/create-window.dto';
import {
  DoctorNotFoundError,
  TimeOffConflictsAppointmentsError,
  WindowOverlapError,
} from './errors';

export interface WindowView {
  readonly id: string;
  readonly doctorId: string;
  readonly clinicId: string;
  readonly weekday: Weekday;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly slotMinutes: number;
  readonly slotCount: number;
}

export interface TimeOffView {
  readonly id: string;
  readonly doctorId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly reason: string | null;
}

export type CreateWindowInput = CreateWindowDto;
export type CreateTimeOffInput = CreateTimeOffDto;

function slotCount(startMinute: number, endMinute: number, slotMinutes: number): number {
  return Math.floor((endMinute - startMinute) / slotMinutes);
}

function toWindowView(row: DoctorWorkingWindow): WindowView {
  return {
    id: row.id,
    doctorId: row.doctorId,
    clinicId: row.clinicId,
    weekday: row.weekday,
    startMinute: row.startMinute,
    endMinute: row.endMinute,
    slotMinutes: row.slotMinutes,
    slotCount: slotCount(row.startMinute, row.endMinute, row.slotMinutes),
  };
}

function toTimeOffView(row: DoctorTimeOff): TimeOffView {
  return {
    id: row.id,
    doctorId: row.doctorId,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    reason: row.reason,
  };
}

/** Half-open intervals [a, b) and [c, d) overlap iff a < d && c < b. */
function windowsOverlap(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA;
}

@Injectable()
export class SchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  async createWindow(doctorId: string, input: CreateWindowInput): Promise<WindowView> {
    await this.requireDoctor(doctorId);

    return this.prisma.runInTransaction(async (tx) => {
      const clinic = await tx.clinic.findUnique({
        where: { id: input.clinicId },
        select: { id: true },
      });
      if (!clinic) {
        throw new ClinicNotFoundError();
      }

      const existing = await tx.doctorWorkingWindow.findMany({
        where: {
          doctorId,
          clinicId: input.clinicId,
          weekday: input.weekday,
        },
      });

      for (const window of existing) {
        if (
          windowsOverlap(input.startMinute, input.endMinute, window.startMinute, window.endMinute)
        ) {
          throw new WindowOverlapError();
        }
      }

      const created = await tx.doctorWorkingWindow.create({
        data: {
          doctorId,
          clinicId: input.clinicId,
          weekday: input.weekday,
          startMinute: input.startMinute,
          endMinute: input.endMinute,
          slotMinutes: input.slotMinutes,
          updatedAt: new Date(),
        },
      });
      return toWindowView(created);
    });
  }

  async deleteWindow(doctorId: string, windowId: string): Promise<void> {
    await this.requireDoctor(doctorId);
    const result = await this.prisma.doctorWorkingWindow.deleteMany({
      where: { id: windowId, doctorId },
    });
    if (result.count === 0) {
      throw new NotFoundException();
    }
  }

  async getSchedule(
    doctorId: string,
  ): Promise<{ doctorId: string; windows: WindowView[]; timeOff: TimeOffView[] }> {
    await this.requireDoctor(doctorId);
    const [windows, timeOff] = await Promise.all([
      this.prisma.doctorWorkingWindow.findMany({
        where: { doctorId },
        orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
      }),
      this.prisma.doctorTimeOff.findMany({
        where: { doctorId },
        orderBy: { startsAt: 'asc' },
      }),
    ]);
    return {
      doctorId,
      windows: windows.map(toWindowView),
      timeOff: timeOff.map(toTimeOffView),
    };
  }

  async createTimeOff(doctorId: string, input: CreateTimeOffInput): Promise<TimeOffView> {
    await this.requireDoctor(doctorId);

    return this.prisma.runInTransaction(async (tx) => {
      const blocking = await tx.appointment.findMany({
        where: {
          doctorId,
          status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
          startsAt: { lt: input.endsAt },
          endsAt: { gt: input.startsAt },
        },
        select: {
          id: true,
          startsAt: true,
          patientId: true,
          clinicId: true,
        },
        orderBy: { startsAt: 'asc' },
      });

      if (blocking.length > 0) {
        throw new TimeOffConflictsAppointmentsError(blocking);
      }

      const created = await tx.doctorTimeOff.create({
        data: {
          doctorId,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          reason: input.reason ?? null,
        },
      });
      return toTimeOffView(created);
    });
  }

  async deleteTimeOff(doctorId: string, timeOffId: string): Promise<void> {
    await this.requireDoctor(doctorId);
    const result = await this.prisma.doctorTimeOff.deleteMany({
      where: { id: timeOffId, doctorId },
    });
    if (result.count === 0) {
      throw new NotFoundException();
    }
  }

  private async requireDoctor(doctorId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: doctorId },
      select: { role: true },
    });
    if (!user || user.role !== 'DOCTOR') {
      throw new DoctorNotFoundError();
    }
  }
}
