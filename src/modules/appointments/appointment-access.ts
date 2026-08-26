import type { Role } from '@prisma/client';

export interface AppointmentScopeSubject {
  readonly userId: string;
  readonly role: Role;
  /** Empty for non-receptionists. */
  readonly assignedClinicIds: readonly string[];
}

export interface AppointmentScopeTarget {
  readonly patientId: string;
  readonly doctorId: string;
  readonly clinicId: string;
}

function isAssignedReceptionist(s: AppointmentScopeSubject, clinicId: string): boolean {
  return s.role === 'RECEPTIONIST' && s.assignedClinicIds.includes(clinicId);
}

/** Who may read an appointment (FR-024). Out-of-scope callers get 404, not 403. */
export function canReadAppointment(s: AppointmentScopeSubject, t: AppointmentScopeTarget): boolean {
  switch (s.role) {
    case 'ADMIN':
      return true;
    case 'PATIENT':
      return s.userId === t.patientId;
    case 'DOCTOR':
      return s.userId === t.doctorId;
    case 'RECEPTIONIST':
      return isAssignedReceptionist(s, t.clinicId);
    default:
      return false;
  }
}

/**
 * Who may cancel (FR-020, FR-027). Patient cutoff is applied separately by
 * appointment-policy so "who" and "when" stay independent.
 */
export function canCancelAppointment(
  s: AppointmentScopeSubject,
  t: AppointmentScopeTarget,
): boolean {
  if (s.role === 'ADMIN') {
    return true;
  }
  if (s.role === 'PATIENT') {
    return s.userId === t.patientId;
  }
  if (s.role === 'DOCTOR') {
    return s.userId === t.doctorId;
  }
  if (s.role === 'RECEPTIONIST') {
    return isAssignedReceptionist(s, t.clinicId);
  }
  return false;
}

/** Status transitions are ADMIN or the assigned doctor only (FR-022). */
export function canTransitionStatus(
  s: AppointmentScopeSubject,
  t: AppointmentScopeTarget,
): boolean {
  if (s.role === 'ADMIN') {
    return true;
  }
  if (s.role === 'DOCTOR') {
    return s.userId === t.doctorId;
  }
  return false;
}
