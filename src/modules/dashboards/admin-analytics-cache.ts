import { Injectable, Logger } from '@nestjs/common';

import { CacheStoreUnavailableError } from '../redis/errors';
import { CacheService } from '../redis/redis.service';
import type { DoctorUtilizationRow, StartTimeCount } from './dashboard-utilization';

const REVIEW_TTL_SECONDS = 300;

export interface AdminReviewScope {
  readonly tenantId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly clinicId: string | null;
}

export interface AdminVolumeBlock {
  readonly total: number;
  readonly scheduled: number;
  readonly inProgress: number;
  readonly completed: number;
  readonly cancelled: number;
  readonly noShow: number;
  readonly cancellationRate: number | null;
  readonly bookedMinutes: number;
  readonly availableMinutes: number;
  readonly utilization: number | null;
}

export interface AdminClinicBlock extends AdminVolumeBlock {
  readonly clinicId: string;
  readonly clinicName: string;
  readonly isActive: boolean;
}

export interface AdminReviewView {
  readonly startDate: string;
  readonly endDate: string;
  readonly clinicId: string | null;
  readonly generatedAt: Date;
  readonly overall: AdminVolumeBlock;
  readonly clinics: readonly AdminClinicBlock[];
  readonly doctors: readonly DoctorUtilizationRow[];
  readonly popularStartTimes: readonly StartTimeCount[];
}

function cacheKey(scope: AdminReviewScope): string {
  return `dash:admin:${scope.tenantId}:${scope.startDate}:${scope.endDate}:${scope.clinicId ?? 'all'}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseView(raw: string): AdminReviewView | null {
  try {
    const parsed: unknown = JSON.parse(raw, (key, value: unknown) => {
      if (key === 'generatedAt' && typeof value === 'string') {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? value : date;
      }
      return value;
    });
    if (
      !isRecord(parsed) ||
      !(parsed['generatedAt'] instanceof Date) ||
      !isRecord(parsed['overall']) ||
      !Array.isArray(parsed['clinics']) ||
      !Array.isArray(parsed['doctors']) ||
      !Array.isArray(parsed['popularStartTimes'])
    ) {
      return null;
    }
    return parsed as unknown as AdminReviewView;
  } catch {
    return null;
  }
}

@Injectable()
export class AdminAnalyticsCache {
  private readonly logger = new Logger(AdminAnalyticsCache.name);

  constructor(private readonly cache: CacheService) {}

  async read(scope: AdminReviewScope): Promise<AdminReviewView | null> {
    try {
      const raw = await this.cache.get(cacheKey(scope));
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

  async write(scope: AdminReviewScope, view: AdminReviewView): Promise<void> {
    try {
      await this.cache.set(cacheKey(scope), JSON.stringify(view), REVIEW_TTL_SECONDS);
    } catch (error) {
      if (this.unavailable(error, 'write')) {
        return;
      }
      throw error;
    }
  }

  async invalidate(scope: AdminReviewScope): Promise<void> {
    try {
      await this.cache.del(cacheKey(scope));
    } catch (error) {
      if (this.unavailable(error, 'invalidate')) {
        return;
      }
      throw error;
    }
  }

  private unavailable(error: unknown, action: string): boolean {
    if (error instanceof CacheStoreUnavailableError) {
      this.logger.warn(`Admin analytics cache ${action} skipped: ${error.message}`);
      return true;
    }
    return false;
  }
}
