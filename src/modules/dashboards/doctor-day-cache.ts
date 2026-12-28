import { Injectable, Logger } from '@nestjs/common';

import { CacheStoreUnavailableError } from '../redis/errors';
import { CacheService } from '../redis/redis.service';
import type { DoctorDayView } from './dashboard-day';

export type DoctorDayScope = 'today' | `date:${string}`;

const COPY_TTL_SECONDS = 60;

function generationKey(tenantId: string, doctorId: string): string {
  return `dash:doctor:${tenantId}:${doctorId}:gen`;
}

function copyKey(
  tenantId: string,
  doctorId: string,
  generation: string,
  scope: DoctorDayScope,
): string {
  return `dash:doctor:${tenantId}:${doctorId}:v:${generation}:scope:${scope}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseGeneration(raw: string | null): string {
  if (raw !== null && /^\d+$/.test(raw)) {
    return raw;
  }
  return '0';
}

function parseView(raw: string): DoctorDayView | null {
  try {
    const parsed: unknown = JSON.parse(raw, (key, value: unknown) => {
      if (
        (key === 'startsAt' ||
          key === 'endsAt' ||
          key === 'generatedAt' ||
          key === 'recordingDeadline') &&
        typeof value === 'string'
      ) {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? value : date;
      }
      return value;
    });
    if (
      !isRecord(parsed) ||
      !(parsed['generatedAt'] instanceof Date) ||
      !isRecord(parsed['summary']) ||
      !Array.isArray(parsed['clinics']) ||
      !Array.isArray(parsed['additionalOpenAppointments']) ||
      !Array.isArray(parsed['upcomingAppointments']) ||
      !Array.isArray(parsed['missingRecords']) ||
      !Array.isArray(parsed['stillOpenRecords']) ||
      typeof parsed['pastDeadlineCount'] !== 'number'
    ) {
      return null;
    }
    return parsed as unknown as DoctorDayView;
  } catch {
    return null;
  }
}

@Injectable()
export class DoctorDayCache {
  private readonly logger = new Logger(DoctorDayCache.name);

  constructor(private readonly cache: CacheService) {}

  async read(
    tenantId: string,
    doctorId: string,
    scope: DoctorDayScope,
  ): Promise<DoctorDayView | null> {
    try {
      const generation = parseGeneration(await this.cache.get(generationKey(tenantId, doctorId)));
      const raw = await this.cache.get(copyKey(tenantId, doctorId, generation, scope));
      if (raw === null) {
        return null;
      }
      return parseView(raw);
    } catch (error) {
      if (this.unavailable(error, 'read')) {
        return null;
      }
      throw error;
    }
  }

  async write(
    tenantId: string,
    doctorId: string,
    scope: DoctorDayScope,
    view: DoctorDayView,
  ): Promise<void> {
    try {
      const generation = parseGeneration(await this.cache.get(generationKey(tenantId, doctorId)));
      await this.cache.set(
        copyKey(tenantId, doctorId, generation, scope),
        JSON.stringify(view),
        COPY_TTL_SECONDS,
      );
    } catch (error) {
      if (this.unavailable(error, 'write')) {
        return;
      }
      throw error;
    }
  }

  async bump(tenantId: string, doctorId: string): Promise<void> {
    try {
      await this.cache.incrementBy(generationKey(tenantId, doctorId), 1);
    } catch (error) {
      if (this.unavailable(error, 'bump')) {
        return;
      }
      throw error;
    }
  }

  private unavailable(error: unknown, action: string): boolean {
    if (error instanceof CacheStoreUnavailableError) {
      this.logger.warn(`Doctor day cache ${action} skipped: ${error.message}`);
      return true;
    }
    return false;
  }
}
