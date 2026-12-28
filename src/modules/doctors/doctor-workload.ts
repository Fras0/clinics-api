import { DateTime } from 'luxon';

import { DoctorUpdateForbiddenError } from './errors';

export interface IsoWeekRange {
  readonly start: Date;
  readonly endExclusive: Date;
}

/**
 * Returns the current Monday 00:00:00.000 UTC through next Monday 00:00:00.000 UTC
 * half-open range (`[start, endExclusive)`).
 */
export function currentIsoWeekUtcRange(now: Date = new Date()): IsoWeekRange {
  const start = DateTime.fromJSDate(now, { zone: 'utc' }).startOf('week');
  const endExclusive = start.plus({ weeks: 1 });
  return {
    start: start.toJSDate(),
    endExclusive: endExclusive.toJSDate(),
  };
}

export interface DoctorUpdateInputShape {
  readonly firstName?: string;
  readonly lastName?: string;
  readonly specialty?: string;
  readonly phone?: string;
  readonly bio?: string;
  readonly status?: 'ACTIVE' | 'ON_LEAVE';
}

/**
 * Enforces doctor update authorization:
 * - ADMIN may update any doctor and any field.
 * - DOCTOR may ONLY update their own profile (`doctorId === auth.userId`) and
 *   ONLY the fields `phone`, `bio`, and `status`.
 */
export function assertDoctorUpdateAllowed(
  auth: { readonly role: string; readonly userId: string },
  doctorId: string,
  input: DoctorUpdateInputShape,
): void {
  if (auth.role === 'ADMIN') {
    return;
  }
  if (auth.role !== 'DOCTOR' || auth.userId !== doctorId) {
    throw new DoctorUpdateForbiddenError();
  }
  if (
    input.firstName !== undefined ||
    input.lastName !== undefined ||
    input.specialty !== undefined
  ) {
    throw new DoctorUpdateForbiddenError();
  }
}
