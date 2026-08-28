import type { Role } from '@prisma/client';

import {
  canReadClinicalContent,
  canReadPrescription,
  receptionistViewOnly,
  resolveMedicalHistoryAccess,
  type ClinicalAccessSubject,
  type ClinicalRecordTarget,
} from '../../src/modules/medical-records/clinical-access';

const clinicId = '11111111-1111-4111-8111-111111111111';
const patientA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const patientB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const doctorA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const otherUser = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const target: ClinicalRecordTarget = {
  patientId: patientA,
  doctorId: doctorA,
  clinicId,
};

function subject(
  role: Role,
  userId: string,
  opts: { assignedClinicIds?: readonly string[]; isTreatingDoctor?: boolean } = {},
): ClinicalAccessSubject {
  return {
    userId,
    role,
    assignedClinicIds: opts.assignedClinicIds ?? [],
    isTreatingDoctor: opts.isTreatingDoctor ?? false,
  };
}

describe('clinical-access (FR-008 through FR-012)', () => {
  describe('canReadClinicalContent', () => {
    it('allows ADMIN for any target (FR-010)', () => {
      expect(canReadClinicalContent(subject('ADMIN', otherUser), target)).toBe(true);
    });

    it('allows PATIENT only for their own record (FR-008)', () => {
      expect(canReadClinicalContent(subject('PATIENT', patientA), target)).toBe(true);
      expect(canReadClinicalContent(subject('PATIENT', patientB), target)).toBe(false);
    });

    it('allows DOCTOR only when treating the patient (FR-009)', () => {
      expect(
        canReadClinicalContent(subject('DOCTOR', doctorA, { isTreatingDoctor: true }), target),
      ).toBe(true);
      expect(
        canReadClinicalContent(subject('DOCTOR', otherUser, { isTreatingDoctor: false }), target),
      ).toBe(false);
    });

    it('denies RECEPTIONIST clinical content (FR-011)', () => {
      expect(
        canReadClinicalContent(
          subject('RECEPTIONIST', otherUser, { assignedClinicIds: [clinicId] }),
          target,
        ),
      ).toBe(false);
    });
  });

  describe('receptionistViewOnly', () => {
    it('is true only for receptionists (FR-011)', () => {
      expect(receptionistViewOnly(subject('RECEPTIONIST', otherUser))).toBe(true);
      expect(receptionistViewOnly(subject('ADMIN', otherUser))).toBe(false);
      expect(receptionistViewOnly(subject('DOCTOR', doctorA))).toBe(false);
      expect(receptionistViewOnly(subject('PATIENT', patientA))).toBe(false);
    });
  });

  describe('resolveMedicalHistoryAccess', () => {
    it('returns full for patient self, treating doctor, and administrator', () => {
      expect(resolveMedicalHistoryAccess(subject('PATIENT', patientA), patientA, false)).toBe(
        'full',
      );
      expect(
        resolveMedicalHistoryAccess(
          subject('DOCTOR', doctorA, { isTreatingDoctor: true }),
          patientA,
          false,
        ),
      ).toBe('full');
      expect(resolveMedicalHistoryAccess(subject('ADMIN', otherUser), patientA, false)).toBe('full');
    });

    it('returns denied for cross-patient and untreating doctor (FR-012 non-disclosure)', () => {
      expect(resolveMedicalHistoryAccess(subject('PATIENT', patientA), patientB, false)).toBe(
        'denied',
      );
      expect(
        resolveMedicalHistoryAccess(
          subject('DOCTOR', otherUser, { isTreatingDoctor: false }),
          patientA,
          false,
        ),
      ).toBe('denied');
    });

    it('returns non-clinical for assigned receptionist with records at clinic (FR-011)', () => {
      expect(
        resolveMedicalHistoryAccess(
          subject('RECEPTIONIST', otherUser, { assignedClinicIds: [clinicId] }),
          patientA,
          true,
        ),
      ).toBe('non-clinical');
      expect(
        resolveMedicalHistoryAccess(
          subject('RECEPTIONIST', otherUser, { assignedClinicIds: [clinicId] }),
          patientA,
          false,
        ),
      ).toBe('denied');
    });
  });

  describe('canReadPrescription (FR-019)', () => {
    it('grants assigned receptionists full prescription access', () => {
      expect(
        canReadPrescription(
          subject('RECEPTIONIST', otherUser, { assignedClinicIds: [clinicId] }),
          target,
        ),
      ).toBe(true);
      expect(
        canReadPrescription(
          subject('RECEPTIONIST', otherUser, { assignedClinicIds: ['other-clinic'] }),
          target,
        ),
      ).toBe(false);
    });

    it('follows the clinical read matrix for non-receptionists', () => {
      expect(canReadPrescription(subject('PATIENT', patientA), target)).toBe(true);
      expect(canReadPrescription(subject('PATIENT', patientB), target)).toBe(false);
      expect(
        canReadPrescription(subject('DOCTOR', doctorA, { isTreatingDoctor: true }), target),
      ).toBe(true);
    });
  });
});
