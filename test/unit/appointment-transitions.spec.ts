import type { AppointmentStatus } from '@prisma/client';

import {
  assertTransition,
  canTransition,
} from '../../src/modules/appointments/appointment-transitions';
import { InvalidTransitionError } from '../../src/modules/appointments/errors';

const ALL_STATUSES: readonly AppointmentStatus[] = [
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
];

/** Exactly four legal edges (FR-017, SC-004). */
const ALLOWED = new Set<string>([
  'SCHEDULED->IN_PROGRESS',
  'SCHEDULED->CANCELLED',
  'SCHEDULED->NO_SHOW',
  'IN_PROGRESS->COMPLETED',
]);

describe('appointment-transitions (FR-017)', () => {
  it('covers all 25 ordered status pairs — 4 succeed, 21 throw', () => {
    let allowed = 0;
    let rejected = 0;

    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        const key = `${from}->${to}`;
        if (ALLOWED.has(key)) {
          expect(canTransition(from, to)).toBe(true);
          expect(() => assertTransition(from, to)).not.toThrow();
          allowed += 1;
        } else {
          expect(canTransition(from, to)).toBe(false);
          expect(() => assertTransition(from, to)).toThrow(InvalidTransitionError);
          rejected += 1;
        }
      }
    }

    expect(allowed).toBe(4);
    expect(rejected).toBe(21);
    expect(allowed + rejected).toBe(25);
  });
});
