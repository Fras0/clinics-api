import type { FollowUpStatus } from '@prisma/client';

import {
  canTransition,
  FOLLOW_UP_TRANSITIONS,
} from '../../src/modules/follow-ups/follow-up-transitions';

const ALL: readonly FollowUpStatus[] = ['PENDING', 'SCHEDULED', 'CANCELLED'];

describe('follow-up-transitions (SC-009, FR-025)', () => {
  it('declares the expected legal edges', () => {
    expect(FOLLOW_UP_TRANSITIONS).toEqual({
      PENDING: ['SCHEDULED', 'CANCELLED'],
      SCHEDULED: ['PENDING'],
      CANCELLED: [],
    });
  });

  describe('full 3×3 matrix', () => {
    const legal = new Set([
      'PENDING->SCHEDULED',
      'PENDING->CANCELLED',
      'SCHEDULED->PENDING',
    ]);

    it.each(
      ALL.flatMap((from) => ALL.map((to) => [from, to] as const)),
    )('%s → %s is %s', (from, to) => {
      const key = `${from}->${to}`;
      expect(canTransition(from, to)).toBe(legal.has(key));
    });
  });
});
