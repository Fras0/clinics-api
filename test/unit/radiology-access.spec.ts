import type { Role } from '@prisma/client';

import { canMutate, listScope } from '../../src/modules/radiology/radiology-access';

const patientId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const doctorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function subject(role: Role, userId: string, isTreatingDoctor = false) {
  return { role, userId, isTreatingDoctor };
}

describe('radiology-access', () => {
  describe('listScope', () => {
    it('resolves all for an administrator', () => {
      expect(listScope(subject('ADMIN', otherId))).toBe('all');
    });

    it('resolves all for the patient', () => {
      expect(listScope(subject('PATIENT', patientId))).toBe('all');
    });

    it('resolves all for a treating doctor', () => {
      expect(listScope(subject('DOCTOR', doctorId, true))).toBe('all');
    });

    it('resolves authored-only for a doctor who is not treating', () => {
      expect(listScope(subject('DOCTOR', doctorId, false))).toBe('authored-only');
    });

    it('resolves none for every other subject', () => {
      expect(listScope(subject('RECEPTIONIST', otherId))).toBe('none');
    });
  });

  describe('canMutate', () => {
    const record = { authorId: doctorId };

    it('is true for the author', () => {
      expect(canMutate(subject('DOCTOR', doctorId, false), record)).toBe(true);
    });

    it('is true for an administrator who did not author the row', () => {
      expect(canMutate(subject('ADMIN', otherId), record)).toBe(true);
    });

    it('is false for a treating doctor who is not the author', () => {
      expect(canMutate(subject('DOCTOR', otherId, true), record)).toBe(false);
    });

    it('is false for a patient and a receptionist', () => {
      expect(canMutate(subject('PATIENT', patientId), record)).toBe(false);
      expect(canMutate(subject('RECEPTIONIST', otherId), record)).toBe(false);
    });
  });
});
