import type { AppointmentStatus } from '@prisma/client';

import { InvalidTransitionError } from './errors';

/**
 * Exhaustive legal status edges (FR-017). ACTIVE_STATUSES must stay aligned with
 * the partial unique index predicate on Appointment.
 */
export const ALLOWED_TRANSITIONS: Readonly<
  Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
  SCHEDULED: ['IN_PROGRESS', 'CANCELLED', 'NO_SHOW'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

/** Statuses that occupy a doctor/patient slot (partial unique index predicate). */
export const ACTIVE_STATUSES: readonly AppointmentStatus[] = ['SCHEDULED', 'IN_PROGRESS'];

export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: AppointmentStatus, to: AppointmentStatus): void {
  if (!canTransition(from, to)) {
    throw new InvalidTransitionError();
  }
}
