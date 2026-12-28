import { Prisma, type AppointmentStatus } from '@prisma/client';

import type { PrismaService } from '../prisma/prisma.service';
import type { StartTimeCount } from './dashboard-utilization';

export interface AnalyticsQueryScope {
  readonly tenantId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly clinicId: string | null;
  readonly earliest: Date;
  readonly latest: Date;
}

export interface VisitAggregate {
  readonly clinicId: string;
  readonly doctorId: string;
  readonly status: AppointmentStatus;
  readonly visitCount: number;
  readonly bookedMinutes: number;
}

interface AggregateRaw {
  clinicId: string;
  doctorId: string;
  status: string;
  visitCount: number | bigint | string;
  bookedMinutes: number | bigint | string;
}

interface PopularRaw {
  time: string;
  count: number | bigint | string;
}

function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  if (typeof value === 'object' && value !== null) {
    const parsed = Number(String(value));
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  throw new Error('Aggregate value was not a finite number');
}

function asStatus(value: string): AppointmentStatus {
  if (
    value === 'SCHEDULED' ||
    value === 'IN_PROGRESS' ||
    value === 'COMPLETED' ||
    value === 'CANCELLED' ||
    value === 'NO_SHOW'
  ) {
    return value;
  }
  throw new Error(`Unexpected appointment status '${value}'`);
}

function clinicFilter(clinicId: string | null): Prisma.Sql {
  if (clinicId === null) {
    return Prisma.empty;
  }
  return Prisma.sql`AND a."clinicId" = ${clinicId}::uuid`;
}

export async function loadVisitAggregates(
  db: PrismaService,
  scope: AnalyticsQueryScope,
): Promise<VisitAggregate[]> {
  const rows = await db.$queryRaw<AggregateRaw[]>(Prisma.sql`
    SELECT
      a."clinicId" AS "clinicId",
      a."doctorId" AS "doctorId",
      a."status"::text AS "status",
      COUNT(*)::int AS "visitCount",
      COALESCE(SUM(
        CASE
          WHEN a."status"::text <> 'CANCELLED'
            THEN EXTRACT(EPOCH FROM (a."endsAt" - a."startsAt")) / 60
          ELSE 0
        END
      ), 0)::float8 AS "bookedMinutes"
    FROM "Appointment" a
    INNER JOIN "Clinic" c ON c."id" = a."clinicId"
    WHERE a."tenantId" = ${scope.tenantId}::uuid
      AND c."tenantId" = ${scope.tenantId}::uuid
      AND a."startsAt" >= ${scope.earliest}
      AND a."startsAt" < ${scope.latest}
      AND (a."startsAt" AT TIME ZONE c."timezone")::date >= ${scope.startDate}::date
      AND (a."startsAt" AT TIME ZONE c."timezone")::date <= ${scope.endDate}::date
      ${clinicFilter(scope.clinicId)}
    GROUP BY a."clinicId", a."doctorId", a."status"
  `);
  return rows.map((row) => ({
    clinicId: row.clinicId,
    doctorId: row.doctorId,
    status: asStatus(row.status),
    visitCount: asNumber(row.visitCount),
    bookedMinutes: asNumber(row.bookedMinutes),
  }));
}

export async function loadPopularStartTimes(
  db: PrismaService,
  scope: AnalyticsQueryScope,
): Promise<StartTimeCount[]> {
  const rows = await db.$queryRaw<PopularRaw[]>(Prisma.sql`
    SELECT
      to_char(a."startsAt" AT TIME ZONE c."timezone", 'HH24:MI') AS "time",
      COUNT(*)::int AS "count"
    FROM "Appointment" a
    INNER JOIN "Clinic" c ON c."id" = a."clinicId"
    WHERE a."tenantId" = ${scope.tenantId}::uuid
      AND c."tenantId" = ${scope.tenantId}::uuid
      AND a."startsAt" >= ${scope.earliest}
      AND a."startsAt" < ${scope.latest}
      AND (a."startsAt" AT TIME ZONE c."timezone")::date >= ${scope.startDate}::date
      AND (a."startsAt" AT TIME ZONE c."timezone")::date <= ${scope.endDate}::date
      AND a."status"::text <> 'CANCELLED'
      ${clinicFilter(scope.clinicId)}
    GROUP BY to_char(a."startsAt" AT TIME ZONE c."timezone", 'HH24:MI')
    ORDER BY COUNT(*) DESC, "time" ASC
    LIMIT 50
  `);
  return rows.map((row) => ({
    time: row.time,
    count: asNumber(row.count),
  }));
}
