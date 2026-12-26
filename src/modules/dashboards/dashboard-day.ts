import { localCalendarDate, localWeekday } from '../../common/time/clinic-time';

export type DashboardAppointmentStatus =
  'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

export interface DoctorDayClinicInput {
  readonly clinicId: string;
  readonly clinicName: string;
  readonly timezone: string;
  readonly isActive: boolean;
}

export interface DoctorDayWindowInput {
  readonly clinicId: string;
  readonly weekday: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly slotMinutes: number;
}

export interface DoctorDayAppointmentInput {
  readonly id: string;
  readonly patientId: string;
  readonly patientName: string;
  readonly clinicId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly status: DashboardAppointmentStatus;
  readonly hasClinicalRecord: boolean;
}

export interface DoctorDayInput {
  readonly clinics: readonly DoctorDayClinicInput[];
  readonly windows: readonly DoctorDayWindowInput[];
  readonly appointments: readonly DoctorDayAppointmentInput[];
  /** Past-deadline charting gaps that are not present in `appointments`. */
  readonly pastDeadlineCount: number;
  readonly now: Date;
  readonly requestedDate?: string;
  readonly deadlineHours: number;
}

export interface DoctorDayClinicEntry {
  readonly clinicId: string;
  readonly clinicName: string;
  readonly timezone: string;
  readonly date: string;
}

export interface DoctorDaySummary {
  readonly total: number;
  readonly remaining: number;
  readonly inProgress: number;
  readonly completed: number;
  readonly cancelled: number;
  readonly noShow: number;
  readonly distinctPatients: number;
  readonly distinctPatientsSeen: number;
}

export interface DoctorDayQueueEntry {
  readonly appointmentId: string;
  readonly patientId: string;
  readonly patientName: string;
  readonly clinicId: string;
  readonly clinicName: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly status: DashboardAppointmentStatus;
  readonly hasClinicalRecord: boolean;
  readonly awaitingStart: boolean;
}

export interface DoctorDayMissingRecordEntry {
  readonly appointmentId: string;
  readonly patientId: string;
  readonly patientName: string;
  readonly clinicId: string;
  readonly clinicName: string;
  readonly startsAt: Date;
  readonly status: DashboardAppointmentStatus;
  readonly recordingDeadline: Date;
  readonly pastDeadline: boolean;
}

export interface DoctorDayView {
  readonly clinics: readonly DoctorDayClinicEntry[];
  readonly summary: DoctorDaySummary;
  readonly currentAppointment: DoctorDayQueueEntry | null;
  readonly additionalOpenAppointments: readonly DoctorDayQueueEntry[];
  readonly upcomingAppointments: readonly DoctorDayQueueEntry[];
  readonly missingRecords: readonly DoctorDayMissingRecordEntry[];
  readonly stillOpenRecords: readonly DoctorDayMissingRecordEntry[];
  readonly pastDeadlineCount: number;
  readonly generatedAt: Date;
}

const HOUR_MS = 60 * 60 * 1000;

function appliedDate(clinic: DoctorDayClinicInput, input: DoctorDayInput): string {
  if (input.requestedDate !== undefined) {
    return input.requestedDate;
  }
  return localCalendarDate(input.now, clinic.timezone);
}

function byStartThenId(
  a: { readonly startsAt: Date; readonly id: string },
  b: { readonly startsAt: Date; readonly id: string },
): number {
  const diff = a.startsAt.getTime() - b.startsAt.getTime();
  if (diff !== 0) {
    return diff;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? -1 : 1;
}

function recordingDeadline(endsAt: Date, deadlineHours: number): Date {
  return new Date(endsAt.getTime() + deadlineHours * HOUR_MS);
}

function isChartable(status: DashboardAppointmentStatus): boolean {
  return status === 'IN_PROGRESS' || status === 'COMPLETED';
}

/**
 * Assembles one doctor's day from rows the caller already loaded.
 * Does not read a clock; `input.now` is the calculation instant.
 */
export function assembleDoctorDay(input: DoctorDayInput): DoctorDayView {
  const clinicsById = new Map(input.clinics.map((clinic) => [clinic.clinicId, clinic]));
  const included: DoctorDayAppointmentInput[] = [];

  for (const appointment of input.appointments) {
    const clinic = clinicsById.get(appointment.clinicId);
    if (!clinic) {
      throw new Error(
        `Clinic ${appointment.clinicId} is missing for appointment ${appointment.id}`,
      );
    }
    const localDate = localCalendarDate(appointment.startsAt, clinic.timezone);
    if (localDate === appliedDate(clinic, input)) {
      included.push(appointment);
    }
  }

  const includedIds = new Set(included.map((appointment) => appointment.id));
  const named = input.clinics.filter((clinic) => {
    const date = appliedDate(clinic, input);
    const weekday = localWeekday(date, clinic.timezone);
    const hasWindow = input.windows.some(
      (window) => window.clinicId === clinic.clinicId && window.weekday === weekday,
    );
    const hasVisit = included.some((appointment) => appointment.clinicId === clinic.clinicId);
    return hasWindow || hasVisit;
  });
  named.sort((a, b) => {
    if (a.clinicName !== b.clinicName) {
      return a.clinicName < b.clinicName ? -1 : 1;
    }
    if (a.clinicId === b.clinicId) {
      return 0;
    }
    return a.clinicId < b.clinicId ? -1 : 1;
  });

  const countStatus = (status: DashboardAppointmentStatus): number =>
    included.filter((appointment) => appointment.status === status).length;

  const distinctPatients = new Set(included.map((appointment) => appointment.patientId));
  const distinctPatientsSeen = new Set(
    included
      .filter((appointment) => isChartable(appointment.status))
      .map((appointment) => appointment.patientId),
  );

  const inProgress = included
    .filter((appointment) => appointment.status === 'IN_PROGRESS')
    .sort(byStartThenId);
  const upcoming = included
    .filter((appointment) => appointment.status === 'SCHEDULED')
    .sort(byStartThenId);

  const toQueue = (appointment: DoctorDayAppointmentInput): DoctorDayQueueEntry => {
    const clinic = clinicsById.get(appointment.clinicId);
    if (!clinic) {
      throw new Error(
        `Clinic ${appointment.clinicId} is missing for appointment ${appointment.id}`,
      );
    }
    return {
      appointmentId: appointment.id,
      patientId: appointment.patientId,
      patientName: appointment.patientName,
      clinicId: appointment.clinicId,
      clinicName: clinic.clinicName,
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      status: appointment.status,
      hasClinicalRecord: appointment.hasClinicalRecord,
      awaitingStart:
        appointment.status === 'SCHEDULED' && appointment.startsAt.getTime() <= input.now.getTime(),
    };
  };

  const toGap = (appointment: DoctorDayAppointmentInput): DoctorDayMissingRecordEntry => {
    const clinic = clinicsById.get(appointment.clinicId);
    if (!clinic) {
      throw new Error(
        `Clinic ${appointment.clinicId} is missing for appointment ${appointment.id}`,
      );
    }
    const deadline = recordingDeadline(appointment.endsAt, input.deadlineHours);
    return {
      appointmentId: appointment.id,
      patientId: appointment.patientId,
      patientName: appointment.patientName,
      clinicId: appointment.clinicId,
      clinicName: clinic.clinicName,
      startsAt: appointment.startsAt,
      status: appointment.status,
      recordingDeadline: deadline,
      pastDeadline: input.now.getTime() > deadline.getTime(),
    };
  };

  const missingRecords = included
    .filter((appointment) => isChartable(appointment.status) && !appointment.hasClinicalRecord)
    .sort(byStartThenId)
    .map(toGap);

  const otherGaps = input.appointments.filter(
    (appointment) =>
      !includedIds.has(appointment.id) &&
      isChartable(appointment.status) &&
      !appointment.hasClinicalRecord,
  );
  const stillOpenRecords = otherGaps
    .filter((appointment) => {
      const deadline = recordingDeadline(appointment.endsAt, input.deadlineHours);
      return input.now.getTime() <= deadline.getTime();
    })
    .map(toGap)
    .sort((a, b) => {
      const deadlineDiff = a.recordingDeadline.getTime() - b.recordingDeadline.getTime();
      if (deadlineDiff !== 0) {
        return deadlineDiff;
      }
      const startDiff = a.startsAt.getTime() - b.startsAt.getTime();
      if (startDiff !== 0) {
        return startDiff;
      }
      if (a.appointmentId === b.appointmentId) {
        return 0;
      }
      return a.appointmentId < b.appointmentId ? -1 : 1;
    });
  const listedPastDeadline = otherGaps.filter((appointment) => {
    const deadline = recordingDeadline(appointment.endsAt, input.deadlineHours);
    return input.now.getTime() > deadline.getTime();
  }).length;

  const current = inProgress[0];

  return {
    clinics: named.map((clinic) => ({
      clinicId: clinic.clinicId,
      clinicName: clinic.clinicName,
      timezone: clinic.timezone,
      date: appliedDate(clinic, input),
    })),
    summary: {
      total: included.length,
      remaining: countStatus('SCHEDULED'),
      inProgress: countStatus('IN_PROGRESS'),
      completed: countStatus('COMPLETED'),
      cancelled: countStatus('CANCELLED'),
      noShow: countStatus('NO_SHOW'),
      distinctPatients: distinctPatients.size,
      distinctPatientsSeen: distinctPatientsSeen.size,
    },
    currentAppointment: current ? toQueue(current) : null,
    additionalOpenAppointments: inProgress.slice(1).map(toQueue),
    upcomingAppointments: upcoming.map(toQueue),
    missingRecords,
    stillOpenRecords,
    pastDeadlineCount: input.pastDeadlineCount + listedPastDeadline,
    generatedAt: input.now,
  };
}
