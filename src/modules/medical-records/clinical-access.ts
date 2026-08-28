import type { Role } from '@prisma/client';

export interface ClinicalAccessSubject {
  readonly userId: string;
  readonly role: Role;
  /** Empty for non-receptionists. */
  readonly assignedClinicIds: readonly string[];
  /** True when the requester is a doctor who has treated the target patient (FR-009). */
  readonly isTreatingDoctor: boolean;
}

/** @deprecated Use {@link ClinicalAccessSubject}. */
export type ClinicalScopeSubject = ClinicalAccessSubject;

export interface ClinicalAccessTarget {
  readonly patientId: string;
  readonly clinicId: string;
}

export interface ClinicalRecordTarget extends ClinicalAccessTarget {
  readonly doctorId: string;
}

/** @deprecated Use {@link ClinicalRecordTarget}. */
export type ClinicalScopeTarget = ClinicalRecordTarget;

/**
 * Who may read clinical content (FR-008 through FR-012). Out-of-scope callers
 * get 404, not 403. Receptionists never receive clinical fields (FR-011).
 */
export function canReadClinicalContent(
  subject: ClinicalAccessSubject,
  target: ClinicalRecordTarget,
): boolean {
  switch (subject.role) {
    case 'ADMIN':
      return true;
    case 'PATIENT':
      return subject.userId === target.patientId;
    case 'DOCTOR':
      return subject.isTreatingDoctor;
    case 'RECEPTIONIST':
      return false;
    default:
      return false;
  }
}

/** Receptionists receive visit facts only, never clinical fields (FR-011). */
export function receptionistViewOnly(subject: ClinicalAccessSubject): boolean {
  return subject.role === 'RECEPTIONIST';
}

/** FR-019: receptionists assigned to the visit clinic may read prescriptions in full. */
export function canReadPrescription(
  subject: ClinicalAccessSubject,
  target: ClinicalRecordTarget,
): boolean {
  if (subject.role === 'RECEPTIONIST' && subject.assignedClinicIds.includes(target.clinicId)) {
    return true;
  }
  return canReadClinicalContent(subject, target);
}

export type MedicalHistoryAccess = 'full' | 'non-clinical' | 'denied';

/** Gate for GET /patients/:patientId/medical-history (FR-008 through FR-012). */
export function resolveMedicalHistoryAccess(
  subject: ClinicalAccessSubject,
  patientId: string,
  hasRecordsAtAssignedClinic: boolean,
): MedicalHistoryAccess {
  switch (subject.role) {
    case 'ADMIN':
      return 'full';
    case 'PATIENT':
      return subject.userId === patientId ? 'full' : 'denied';
    case 'DOCTOR':
      return subject.isTreatingDoctor ? 'full' : 'denied';
    case 'RECEPTIONIST':
      return hasRecordsAtAssignedClinic ? 'non-clinical' : 'denied';
    default:
      return 'denied';
  }
}
