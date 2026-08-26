import {
  canCancelAppointment,
  canReadAppointment,
  canTransitionStatus,
  type AppointmentScopeSubject,
  type AppointmentScopeTarget,
} from '../../src/modules/appointments/appointment-access';

const clinicA = '11111111-1111-4111-8111-111111111111';
const clinicB = '22222222-2222-4222-8222-222222222222';
const patientId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const doctorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherUser = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const target: AppointmentScopeTarget = {
  patientId,
  doctorId,
  clinicId: clinicA,
};

function subject(
  role: AppointmentScopeSubject['role'],
  userId: string,
  assignedClinicIds: readonly string[] = [],
): AppointmentScopeSubject {
  return { userId, role, assignedClinicIds };
}

describe('appointment-access (FR-024, FR-027)', () => {
  describe('canReadAppointment', () => {
    it('allows ADMIN for any target', () => {
      expect(canReadAppointment(subject('ADMIN', otherUser), target)).toBe(true);
    });

    it('allows PATIENT only for their own appointment', () => {
      expect(canReadAppointment(subject('PATIENT', patientId), target)).toBe(true);
      expect(canReadAppointment(subject('PATIENT', otherUser), target)).toBe(false);
    });

    it('allows DOCTOR only when assigned to the appointment', () => {
      expect(canReadAppointment(subject('DOCTOR', doctorId), target)).toBe(true);
      expect(canReadAppointment(subject('DOCTOR', otherUser), target)).toBe(false);
    });

    it('allows RECEPTIONIST only when assigned to the clinic', () => {
      expect(
        canReadAppointment(subject('RECEPTIONIST', otherUser, [clinicA, clinicB]), target),
      ).toBe(true);
      expect(canReadAppointment(subject('RECEPTIONIST', otherUser, [clinicB]), target)).toBe(false);
      expect(canReadAppointment(subject('RECEPTIONIST', otherUser, []), target)).toBe(false);
    });
  });

  describe('canCancelAppointment', () => {
    it('allows ADMIN, assigned patient, assigned doctor, and assigned receptionist', () => {
      expect(canCancelAppointment(subject('ADMIN', otherUser), target)).toBe(true);
      expect(canCancelAppointment(subject('PATIENT', patientId), target)).toBe(true);
      expect(canCancelAppointment(subject('DOCTOR', doctorId), target)).toBe(true);
      expect(canCancelAppointment(subject('RECEPTIONIST', otherUser, [clinicA]), target)).toBe(
        true,
      );
    });

    it('denies unassigned receptionist and unrelated patient/doctor', () => {
      expect(canCancelAppointment(subject('RECEPTIONIST', otherUser, []), target)).toBe(false);
      expect(canCancelAppointment(subject('RECEPTIONIST', otherUser, [clinicB]), target)).toBe(
        false,
      );
      expect(canCancelAppointment(subject('PATIENT', otherUser), target)).toBe(false);
      expect(canCancelAppointment(subject('DOCTOR', otherUser), target)).toBe(false);
    });
  });

  describe('canTransitionStatus', () => {
    it('allows only ADMIN and the assigned doctor', () => {
      expect(canTransitionStatus(subject('ADMIN', otherUser), target)).toBe(true);
      expect(canTransitionStatus(subject('DOCTOR', doctorId), target)).toBe(true);
      expect(canTransitionStatus(subject('DOCTOR', otherUser), target)).toBe(false);
      expect(canTransitionStatus(subject('PATIENT', patientId), target)).toBe(false);
      expect(canTransitionStatus(subject('RECEPTIONIST', otherUser, [clinicA]), target)).toBe(
        false,
      );
    });
  });
});
