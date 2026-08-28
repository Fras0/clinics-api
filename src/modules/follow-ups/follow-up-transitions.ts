import type { FollowUpStatus } from '@prisma/client';

/**
 * Legal follow-up status edges (FR-025). CANCELLED is terminal.
 */
export const FOLLOW_UP_TRANSITIONS: Readonly<Record<FollowUpStatus, readonly FollowUpStatus[]>> = {
  PENDING: ['SCHEDULED', 'CANCELLED'],
  SCHEDULED: ['PENDING'],
  CANCELLED: [],
};

export function canTransition(from: FollowUpStatus, to: FollowUpStatus): boolean {
  return FOLLOW_UP_TRANSITIONS[from].includes(to);
}
