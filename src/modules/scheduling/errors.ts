import type { ErrorCategory } from '../../common/filters/http-exception.filter';

/**
 * Typed domain errors for the scheduling module (constitution I/V).
 */
export abstract class SchedulingDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class DoctorNotFoundError extends SchedulingDomainError {
  readonly i18nKey = 'scheduling.doctor_not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Doctor not found');
  }
}

export class WindowOverlapError extends SchedulingDomainError {
  readonly i18nKey = 'scheduling.window_overlap';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This working window overlaps an existing one');
  }
}

export interface BlockingAppointment {
  readonly id: string;
  readonly startsAt: Date;
  readonly patientId: string;
  readonly clinicId: string;
}

export class TimeOffConflictsAppointmentsError extends SchedulingDomainError {
  readonly i18nKey = 'scheduling.time_off_conflicts_appointments';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;
  readonly details: { readonly blockingAppointments: readonly BlockingAppointment[] };

  constructor(blockingAppointments: readonly BlockingAppointment[]) {
    super('Time off cannot be saved while appointments remain booked in this period');
    this.details = { blockingAppointments };
  }
}
