import type { ErrorCategory } from '../../common/filters/http-exception.filter';

/**
 * Typed domain errors for the appointments module (constitution I/V).
 */
export abstract class AppointmentsDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class AppointmentNotFoundError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('Appointment not found');
  }
}

export class SlotNotBookableError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.slot_not_bookable';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('This time is not available for booking');
  }
}

export class SlotAlreadyBookedError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.slot_already_booked';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This time slot has already been booked');
  }
}

export class PatientOverlapError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.patient_overlap';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('You already have an appointment at this time');
  }
}

export class InvalidTransitionError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.invalid_transition';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('This appointment cannot move to the requested state');
  }
}

export class CutoffPassedError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.cutoff_passed';
  readonly httpStatus = 403;
  readonly errorCategory = 'FORBIDDEN' as const;

  constructor() {
    super('This appointment can no longer be changed online');
  }
}

export class NoShowTooEarlyError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.no_show_too_early';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('An appointment cannot be marked as a no-show before it ends');
  }
}

export class RescheduleImmutableFieldsError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.reschedule_immutable_fields';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('Only the time can be rescheduled');
  }
}

/** Fail-closed when the slot lock store cannot enforce single occupancy (FR-032). */
export class BookingUnavailableError extends AppointmentsDomainError {
  readonly i18nKey = 'appointments.booking_unavailable';
  readonly httpStatus = 503;
  readonly errorCategory = 'SERVICE_UNAVAILABLE' as const;

  constructor() {
    super('Booking is temporarily unavailable');
  }
}
