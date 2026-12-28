import { Inject, Injectable } from '@nestjs/common';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { DistributedLockService } from '../redis/distributed-lock.service';
import { CacheStoreUnavailableError } from '../redis/errors';
import { BookingUnavailableError, SlotAlreadyBookedError } from './errors';

function slotLockName(tenantId: string, doctorId: string, startsAt: Date): string {
  return `appointment:${tenantId}:doctor:${doctorId}:slot:${startsAt.toISOString()}`;
}

/**
 * Thin try-lock wrapper for booking/reschedule (FR-012, FR-032).
 * Losers fail immediately; lock-store outage fails closed with 503.
 */
@Injectable()
export class BookingLockService {
  constructor(
    private readonly locks: DistributedLockService,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  async withSlotLock<T>(
    tenantId: string,
    doctorId: string,
    startsAt: Date,
    work: () => Promise<T>,
  ): Promise<T> {
    const name = slotLockName(tenantId, doctorId, startsAt);
    let holderToken: string | undefined;
    try {
      // When Redis is paused the TCP socket can still look "ready" and SET hangs;
      // bound the wait so FR-032 fails closed instead of stalling the request.
      const result = await this.acquireWithTimeout(name);
      if (!result.acquired || result.holderToken === undefined) {
        throw new SlotAlreadyBookedError();
      }
      holderToken = result.holderToken;
    } catch (error) {
      if (error instanceof CacheStoreUnavailableError) {
        throw new BookingUnavailableError();
      }
      throw error;
    }

    try {
      return await work();
    } finally {
      try {
        await this.locks.release(name, holderToken);
      } catch {
        // Release failures must not undo a committed booking.
      }
    }
  }

  private async acquireWithTimeout(name: string) {
    const ttlMs = this.config.appointmentSlotLockTtlMs;
    const budgetMs = Math.max(this.config.healthProbeTimeoutMs, 1_000);
    return Promise.race([
      this.locks.acquire(name, { ttlMs }),
      new Promise<never>((_, reject) => {
        const timer = setTimeout(() => {
          reject(new CacheStoreUnavailableError('lock acquire timed out'));
        }, budgetMs);
        timer.unref();
      }),
    ]);
  }
}
