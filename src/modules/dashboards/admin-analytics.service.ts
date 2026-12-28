import { Injectable, Logger } from '@nestjs/common';
import type { AppointmentStatus } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { localMinutesToInstant } from '../../common/time/clinic-time';
import { PrismaService } from '../prisma/prisma.service';
import type { AdminReviewScope, AdminReviewView, AdminVolumeBlock } from './admin-analytics-cache';
import { AdminAnalyticsCache } from './admin-analytics-cache';
import {
  loadPopularStartTimes,
  loadVisitAggregates,
  type VisitAggregate,
} from './admin-analytics.query';
import { compareCalendarDates, eachCalendarDate, inclusiveDayCount } from './dashboard-dates';
import {
  availableMinutes,
  orderDoctors,
  rankStartTimes,
  roundPercent,
  type DoctorUtilizationRow,
} from './dashboard-utilization';
import type { AdminAnalyticsQueryDto } from './dto/admin-analytics.query-dto';
import { ClinicNotFoundError, RangeInvertedError, RangeTooLongError } from './errors';

const HOUR_MS = 60 * 60 * 1000;

function coarseBounds(startDate: string, endDate: string): { earliest: Date; latest: Date } {
  const start = localMinutesToInstant(startDate, 0, 'UTC');
  const endExclusive = new Date(localMinutesToInstant(endDate, 0, 'UTC').getTime() + 24 * HOUR_MS);
  const pad = 14 * HOUR_MS;
  return {
    earliest: new Date(start.getTime() - pad),
    latest: new Date(endExclusive.getTime() + pad),
  };
}

function countStatus(rows: readonly VisitAggregate[], status: AppointmentStatus): number {
  return rows.filter((row) => row.status === status).reduce((sum, row) => sum + row.visitCount, 0);
}

function volume(rows: readonly VisitAggregate[], available: number): AdminVolumeBlock {
  const scheduled = countStatus(rows, 'SCHEDULED');
  const inProgress = countStatus(rows, 'IN_PROGRESS');
  const completed = countStatus(rows, 'COMPLETED');
  const cancelled = countStatus(rows, 'CANCELLED');
  const noShow = countStatus(rows, 'NO_SHOW');
  const total = scheduled + inProgress + completed + cancelled + noShow;
  const bookedMinutes = rows.reduce((sum, row) => sum + row.bookedMinutes, 0);
  return {
    total,
    scheduled,
    inProgress,
    completed,
    cancelled,
    noShow,
    cancellationRate: roundPercent(cancelled, total),
    bookedMinutes,
    availableMinutes: available,
    utilization: roundPercent(bookedMinutes, available),
  };
}

@Injectable()
export class AdminAnalyticsService {
  private readonly logger = new Logger(AdminAnalyticsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AdminAnalyticsCache,
  ) {}

  async getReview(
    auth: AuthContext,
    query: AdminAnalyticsQueryDto,
    now: Date,
  ): Promise<AdminReviewView> {
    const tenantId = requireTenantId(auth);
    const requestedClinic = query.clinicId
      ? await this.prisma.clinic.findFirst({ where: { id: query.clinicId, tenantId } })
      : null;
    if (query.clinicId && !requestedClinic) {
      throw new ClinicNotFoundError();
    }
    if (compareCalendarDates(query.endDate, query.startDate) < 0) {
      throw new RangeInvertedError();
    }
    if (inclusiveDayCount(query.startDate, query.endDate) > 366) {
      throw new RangeTooLongError();
    }

    const scope: AdminReviewScope = {
      tenantId,
      startDate: query.startDate,
      endDate: query.endDate,
      clinicId: query.clinicId ?? null,
    };
    if (query.forceRefresh === true) {
      await this.cache.invalidate(scope);
    } else {
      const cached = await this.cache.read(scope);
      if (cached) {
        return cached;
      }
    }

    const view = await this.calculate(tenantId, query, requestedClinic, now);
    try {
      await this.cache.write(scope, view);
    } catch (error) {
      this.logger.warn(
        `Admin analytics cache write failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return view;
  }

  private async calculate(
    tenantId: string,
    query: AdminAnalyticsQueryDto,
    requestedClinic: { id: string; name: string; isActive: boolean } | null,
    now: Date,
  ): Promise<AdminReviewView> {
    const bounds = coarseBounds(query.startDate, query.endDate);
    const scope = {
      tenantId,
      startDate: query.startDate,
      endDate: query.endDate,
      clinicId: query.clinicId ?? null,
      earliest: bounds.earliest,
      latest: bounds.latest,
    };
    const aggregates = await loadVisitAggregates(this.prisma, scope);
    const popular = await loadPopularStartTimes(this.prisma, scope);

    const clinics = requestedClinic
      ? [requestedClinic]
      : await this.clinicsInPractice(tenantId, aggregates);
    const clinicIds = clinics.map((clinic) => clinic.id);
    const windows =
      clinicIds.length === 0
        ? []
        : await this.prisma.doctorWorkingWindow.findMany({
            where: { tenantId, clinicId: { in: clinicIds } },
            include: { clinic: { select: { timezone: true } } },
          });
    const doctorIds = [
      ...new Set([
        ...windows.map((window) => window.doctorId),
        ...aggregates.map((row) => row.doctorId),
      ]),
    ];
    const profiles =
      doctorIds.length === 0
        ? []
        : await this.prisma.user.findMany({
            where: { tenantId, id: { in: doctorIds } },
            select: { id: true, doctorProfile: { select: { fullName: true } } },
          });
    const names = new Map<string, string>();
    for (const profile of profiles) {
      const fullName = profile.doctorProfile?.fullName;
      if (fullName !== undefined) {
        names.set(profile.id, fullName);
      }
    }
    for (const doctorId of doctorIds) {
      if (!names.has(doctorId)) {
        this.logger.error(`Doctor profile missing for ${doctorId}`);
        throw new Error(`Doctor profile missing for ${doctorId}`);
      }
    }

    const timeOff =
      doctorIds.length === 0
        ? []
        : await this.prisma.doctorTimeOff.findMany({
            where: {
              tenantId,
              doctorId: { in: doctorIds },
              startsAt: { lt: bounds.latest },
              endsAt: { gt: bounds.earliest },
            },
          });
    const dates = eachCalendarDate(query.startDate, query.endDate);

    const minutesFor = (doctorId: string, clinicId?: string): number => {
      const doctorWindows = windows.filter(
        (window) =>
          window.doctorId === doctorId && (clinicId === undefined || window.clinicId === clinicId),
      );
      return availableMinutes({
        windows: doctorWindows.map((window) => ({
          clinicId: window.clinicId,
          timezone: window.clinic.timezone,
          weekday: window.weekday,
          startMinute: window.startMinute,
          endMinute: window.endMinute,
          slotMinutes: window.slotMinutes,
        })),
        timeOff: timeOff
          .filter((entry) => entry.doctorId === doctorId)
          .map((entry) => ({ startsAt: entry.startsAt, endsAt: entry.endsAt })),
        dates,
      });
    };

    const doctors: DoctorUtilizationRow[] = [];
    for (const doctorId of doctorIds) {
      const doctorRows = aggregates.filter((row) => row.doctorId === doctorId);
      const visitCount = doctorRows.reduce((sum, row) => sum + row.visitCount, 0);
      const available = minutesFor(doctorId);
      if (available === 0 && visitCount === 0) {
        continue;
      }
      const bookedMinutes = doctorRows.reduce((sum, row) => sum + row.bookedMinutes, 0);
      const doctorName = names.get(doctorId);
      if (doctorName === undefined) {
        this.logger.error(`Doctor profile missing for ${doctorId}`);
        throw new Error(`Doctor profile missing for ${doctorId}`);
      }
      doctors.push({
        doctorId,
        doctorName,
        bookedMinutes,
        availableMinutes: available,
        utilization: roundPercent(bookedMinutes, available),
      });
    }

    const clinicBlocks = clinics
      .map((clinic) => {
        const rows = aggregates.filter((row) => row.clinicId === clinic.id);
        const available = doctorIds.reduce(
          (sum, doctorId) => sum + minutesFor(doctorId, clinic.id),
          0,
        );
        return {
          clinicId: clinic.id,
          clinicName: clinic.name,
          isActive: clinic.isActive,
          ...volume(rows, available),
        };
      })
      .sort((a, b) => {
        if (a.clinicName !== b.clinicName) {
          return a.clinicName < b.clinicName ? -1 : 1;
        }
        if (a.clinicId === b.clinicId) {
          return 0;
        }
        return a.clinicId < b.clinicId ? -1 : 1;
      });

    const availableMinutesTotal = clinicBlocks.reduce(
      (sum, block) => sum + block.availableMinutes,
      0,
    );

    return {
      startDate: query.startDate,
      endDate: query.endDate,
      clinicId: query.clinicId ?? null,
      generatedAt: now,
      overall: volume(aggregates, availableMinutesTotal),
      clinics: clinicBlocks,
      doctors: orderDoctors(doctors),
      popularStartTimes: rankStartTimes(popular),
    };
  }

  private async clinicsInPractice(
    tenantId: string,
    aggregates: readonly VisitAggregate[],
  ): Promise<Array<{ id: string; name: string; isActive: boolean }>> {
    const active = await this.prisma.clinic.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, isActive: true },
    });
    const known = new Set(active.map((clinic) => clinic.id));
    const extraIds = [
      ...new Set(aggregates.map((row) => row.clinicId).filter((id) => !known.has(id))),
    ];
    if (extraIds.length === 0) {
      return active;
    }
    const extras = await this.prisma.clinic.findMany({
      where: { tenantId, id: { in: extraIds } },
      select: { id: true, name: true, isActive: true },
    });
    return [...active, ...extras];
  }
}
