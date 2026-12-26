import { localMinutesToInstant } from '../../src/common/time/clinic-time';
import {
  assembleDoctorDay,
  type DoctorDayAppointmentInput,
  type DoctorDayClinicInput,
  type DoctorDayInput,
  type DoctorDayWindowInput,
} from '../../src/modules/dashboards/dashboard-day';

const NOW = new Date('2026-06-02T15:00:00.000Z');
const DAY = '2026-06-02';

function clinic(
  clinicId: string,
  clinicName: string,
  timezone = 'UTC',
  isActive = true,
): DoctorDayClinicInput {
  return { clinicId, clinicName, timezone, isActive };
}

function windowFor(
  clinicId: string,
  weekday: string,
  startMinute = 540,
  endMinute = 1020,
  slotMinutes = 30,
): DoctorDayWindowInput {
  return { clinicId, weekday, startMinute, endMinute, slotMinutes };
}

function visit(
  partial: Partial<DoctorDayAppointmentInput> & Pick<DoctorDayAppointmentInput, 'id' | 'status'>,
): DoctorDayAppointmentInput {
  const start = partial.startsAt ?? new Date(`${DAY}T08:00:00.000Z`);
  return {
    id: partial.id,
    patientId: partial.patientId ?? `patient-${partial.id}`,
    patientName: partial.patientName ?? `Patient ${partial.id}`,
    clinicId: partial.clinicId ?? 'clinic-a',
    startsAt: start,
    endsAt: partial.endsAt ?? new Date(start.getTime() + 30 * 60 * 1000),
    status: partial.status,
    hasClinicalRecord: partial.hasClinicalRecord ?? false,
  };
}

function input(overrides: Partial<DoctorDayInput> = {}): DoctorDayInput {
  return {
    clinics: overrides.clinics ?? [clinic('clinic-a', 'Alpha Clinic')],
    windows: overrides.windows ?? [windowFor('clinic-a', 'TUESDAY')],
    appointments: overrides.appointments ?? [],
    pastDeadlineCount: overrides.pastDeadlineCount ?? 0,
    now: overrides.now ?? NOW,
    ...(overrides.requestedDate !== undefined ? { requestedDate: overrides.requestedDate } : {}),
    deadlineHours: overrides.deadlineHours ?? 72,
  };
}

function specDayAppointments(): DoctorDayAppointmentInput[] {
  const at = (hour: number, minute: number): Date =>
    new Date(Date.UTC(2026, 5, 2, hour, minute, 0));
  const rows: Array<[string, string, DoctorDayAppointmentInput['status'], number, number]> = [
    ['c1', 'p1', 'COMPLETED', 8, 0],
    ['c2', 'p2', 'COMPLETED', 8, 30],
    ['c3', 'p3', 'COMPLETED', 9, 0],
    ['c4', 'p4', 'COMPLETED', 9, 30],
    ['c5', 'p5', 'COMPLETED', 10, 0],
    ['ip', 'p6', 'IN_PROGRESS', 10, 30],
    ['s1', 'p7', 'SCHEDULED', 11, 0],
    ['s2', 'p8', 'SCHEDULED', 11, 30],
    ['s3', 'p9', 'SCHEDULED', 12, 0],
    ['s4', 'p1', 'SCHEDULED', 12, 30],
    ['x1', 'p10', 'CANCELLED', 13, 0],
    ['n1', 'p2', 'NO_SHOW', 13, 30],
  ];
  return rows.map(([id, patientId, status, hour, minute]) =>
    visit({ id, patientId, patientName: `Name ${patientId}`, status, startsAt: at(hour, minute) }),
  );
}

describe('assembleDoctorDay', () => {
  it('builds the spec-day counts, the open visit, and the waiting queue', () => {
    const view = assembleDoctorDay(
      input({ appointments: specDayAppointments(), requestedDate: DAY }),
    );

    expect(view.summary).toEqual({
      total: 12,
      remaining: 4,
      inProgress: 1,
      completed: 5,
      cancelled: 1,
      noShow: 1,
      distinctPatients: 10,
      distinctPatientsSeen: 6,
    });
    expect(
      view.summary.remaining +
        view.summary.inProgress +
        view.summary.completed +
        view.summary.cancelled +
        view.summary.noShow,
    ).toBe(view.summary.total);

    expect(view.currentAppointment?.appointmentId).toBe('ip');
    expect(view.additionalOpenAppointments).toEqual([]);
    expect(view.upcomingAppointments.map((row) => row.appointmentId)).toEqual([
      's1',
      's2',
      's3',
      's4',
    ]);
    expect(view.upcomingAppointments.every((row) => row.awaitingStart)).toBe(true);
    const listed = [
      view.currentAppointment?.appointmentId,
      ...view.additionalOpenAppointments.map((row) => row.appointmentId),
      ...view.upcomingAppointments.map((row) => row.appointmentId),
    ];
    expect(listed).not.toContain('c1');
    expect(listed).not.toContain('x1');
    expect(listed).not.toContain('n1');
    expect(view.generatedAt).toEqual(NOW);
  });

  it('counts one patient with two visits once', () => {
    const view = assembleDoctorDay(
      input({
        requestedDate: DAY,
        appointments: [
          visit({
            id: 'a',
            patientId: 'same',
            status: 'COMPLETED',
            startsAt: new Date(`${DAY}T08:00:00.000Z`),
          }),
          visit({
            id: 'b',
            patientId: 'same',
            status: 'SCHEDULED',
            startsAt: new Date(`${DAY}T09:00:00.000Z`),
          }),
        ],
      }),
    );
    expect(view.summary.distinctPatients).toBe(1);
    expect(view.summary.distinctPatientsSeen).toBe(1);
    expect(view.summary.total).toBe(2);
  });

  it('keeps a second in-progress visit out of the queue and in the in-progress count', () => {
    const view = assembleDoctorDay(
      input({
        requestedDate: DAY,
        appointments: [
          visit({ id: 'later', status: 'IN_PROGRESS', startsAt: new Date(`${DAY}T11:00:00.000Z`) }),
          visit({
            id: 'earlier',
            status: 'IN_PROGRESS',
            startsAt: new Date(`${DAY}T09:00:00.000Z`),
          }),
        ],
      }),
    );
    expect(view.currentAppointment?.appointmentId).toBe('earlier');
    expect(view.additionalOpenAppointments.map((row) => row.appointmentId)).toEqual(['later']);
    expect(view.summary.inProgress).toBe(2);
    expect(view.upcomingAppointments).toEqual([]);
  });

  it('sets awaitingStart only for a scheduled visit that has already started', () => {
    const view = assembleDoctorDay(
      input({
        requestedDate: DAY,
        appointments: [
          visit({ id: 'past', status: 'SCHEDULED', startsAt: new Date(`${DAY}T14:00:00.000Z`) }),
          visit({ id: 'future', status: 'SCHEDULED', startsAt: new Date(`${DAY}T16:00:00.000Z`) }),
          visit({ id: 'open', status: 'IN_PROGRESS', startsAt: new Date(`${DAY}T10:00:00.000Z`) }),
        ],
      }),
    );
    const past = view.upcomingAppointments.find((row) => row.appointmentId === 'past');
    const future = view.upcomingAppointments.find((row) => row.appointmentId === 'future');
    expect(past?.awaitingStart).toBe(true);
    expect(future?.awaitingStart).toBe(false);
    expect(view.currentAppointment?.awaitingStart).toBe(false);
  });

  it('applies one requested date at every clinic, including a future and a past day', () => {
    const future = assembleDoctorDay(
      input({
        requestedDate: '2026-06-09',
        appointments: [
          visit({
            id: 'soon',
            status: 'SCHEDULED',
            startsAt: new Date('2026-06-09T09:00:00.000Z'),
          }),
        ],
      }),
    );
    expect(future.summary).toMatchObject({ total: 1, remaining: 1, completed: 0 });
    expect(future.clinics[0]?.date).toBe('2026-06-09');

    const past = assembleDoctorDay(
      input({
        requestedDate: '2026-05-26',
        appointments: [
          visit({
            id: 'done',
            status: 'COMPLETED',
            startsAt: new Date('2026-05-26T09:00:00.000Z'),
          }),
        ],
      }),
    );
    expect(past.summary).toMatchObject({ total: 1, completed: 1, remaining: 0 });
    expect(past.currentAppointment).toBeNull();
    expect(past.upcomingAppointments).toEqual([]);
  });

  it('when the date is omitted, counts a visit only on that clinic local today', () => {
    const now = new Date('2026-06-02T20:00:00.000Z');
    const aucklandVisit = localMinutesToInstant('2026-06-03', 600, 'Pacific/Auckland');
    const laVisit = localMinutesToInstant('2026-06-02', 600, 'America/Los_Angeles');
    const staleAuckland = localMinutesToInstant('2026-06-02', 600, 'Pacific/Auckland');
    const view = assembleDoctorDay(
      input({
        now,
        clinics: [
          clinic('akl', 'Auckland Clinic', 'Pacific/Auckland'),
          clinic('lax', 'Los Angeles Clinic', 'America/Los_Angeles'),
        ],
        windows: [windowFor('akl', 'WEDNESDAY'), windowFor('lax', 'TUESDAY')],
        appointments: [
          visit({ id: 'akl-today', clinicId: 'akl', status: 'SCHEDULED', startsAt: aucklandVisit }),
          visit({ id: 'lax-today', clinicId: 'lax', status: 'COMPLETED', startsAt: laVisit }),
          visit({
            id: 'akl-yesterday',
            clinicId: 'akl',
            status: 'COMPLETED',
            startsAt: staleAuckland,
          }),
        ],
      }),
    );
    expect(view.summary.total).toBe(2);
    expect(view.summary.remaining).toBe(1);
    expect(view.summary.completed).toBe(1);
    expect(view.clinics.map((row) => row.clinicId).sort()).toEqual(['akl', 'lax']);
    expect(view.clinics.find((row) => row.clinicId === 'akl')?.date).toBe('2026-06-03');
    expect(view.clinics.find((row) => row.clinicId === 'lax')?.date).toBe('2026-06-02');
    expect(view.upcomingAppointments.map((row) => row.appointmentId)).toEqual(['akl-today']);
  });

  it('names a clinic with a matching window or a visit, including a deactivated clinic, and omits the rest', () => {
    const view = assembleDoctorDay(
      input({
        requestedDate: DAY,
        clinics: [
          clinic('a', 'Clinic A'),
          clinic('b', 'Clinic B'),
          clinic('c', 'Clinic C'),
          clinic('d', 'Clinic D', 'UTC', false),
        ],
        windows: [windowFor('a', 'TUESDAY'), windowFor('d', 'TUESDAY')],
        appointments: [visit({ id: 'only-b', clinicId: 'b', status: 'SCHEDULED' })],
      }),
    );
    expect(view.clinics.map((row) => row.clinicId)).toEqual(['a', 'b', 'd']);
    expect(view.clinics.map((row) => row.date)).toEqual([DAY, DAY, DAY]);
  });

  it('orders named clinics by name then id', () => {
    const view = assembleDoctorDay(
      input({
        requestedDate: DAY,
        clinics: [clinic('b', 'Nile'), clinic('a', 'Nile'), clinic('c', 'Alpha')],
        windows: [windowFor('b', 'TUESDAY'), windowFor('a', 'TUESDAY'), windowFor('c', 'TUESDAY')],
      }),
    );
    expect(view.clinics.map((row) => row.clinicId)).toEqual(['c', 'a', 'b']);
  });

  it('returns an empty day with only the clinics that have a matching window', () => {
    const view = assembleDoctorDay(
      input({
        requestedDate: DAY,
        clinics: [clinic('a', 'Alpha'), clinic('c', 'Cedar')],
        windows: [windowFor('a', 'TUESDAY'), windowFor('c', 'MONDAY')],
        appointments: [],
      }),
    );
    expect(view.summary).toEqual({
      total: 0,
      remaining: 0,
      inProgress: 0,
      completed: 0,
      cancelled: 0,
      noShow: 0,
      distinctPatients: 0,
      distinctPatientsSeen: 0,
    });
    expect(view.currentAppointment).toBeNull();
    expect(view.upcomingAppointments).toEqual([]);
    expect(view.additionalOpenAppointments).toEqual([]);
    expect(view.clinics.map((row) => row.clinicId)).toEqual(['a']);
  });

  it('does not carry clinical content', () => {
    const view = assembleDoctorDay(
      input({ appointments: specDayAppointments(), requestedDate: DAY }),
    );
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('chiefComplaint');
    expect(serialized).not.toContain('diagnosis');
    expect(serialized).not.toContain('clinicalNotes');
    expect(serialized).not.toContain('vitals');
    expect(serialized).not.toContain('prescription');
  });

  it('lists selected-day visits that still need a record, including those past the deadline', () => {
    const selected = '2026-05-20';
    const onDay = (hour: number): Date =>
      new Date(`2026-05-20T${String(hour).padStart(2, '0')}:00:00.000Z`);
    const view = assembleDoctorDay(
      input({
        now: new Date('2026-05-28T12:00:00.000Z'),
        requestedDate: selected,
        deadlineHours: 72,
        appointments: [
          visit({
            id: 'open-gap',
            status: 'IN_PROGRESS',
            startsAt: onDay(8),
            hasClinicalRecord: false,
          }),
          visit({
            id: 'done-gap',
            status: 'COMPLETED',
            startsAt: onDay(9),
            hasClinicalRecord: false,
          }),
          visit({
            id: 'done-recorded',
            status: 'COMPLETED',
            startsAt: onDay(10),
            hasClinicalRecord: true,
          }),
          visit({
            id: 'waiting',
            status: 'SCHEDULED',
            startsAt: onDay(11),
            hasClinicalRecord: false,
          }),
          visit({
            id: 'cancelled',
            status: 'CANCELLED',
            startsAt: onDay(12),
            hasClinicalRecord: false,
          }),
          visit({ id: 'missed', status: 'NO_SHOW', startsAt: onDay(13), hasClinicalRecord: false }),
        ],
      }),
    );
    expect(view.missingRecords.map((row) => row.appointmentId)).toEqual(['open-gap', 'done-gap']);
    expect(view.missingRecords.every((row) => row.pastDeadline)).toBe(true);
    expect(view.missingRecords[0]?.recordingDeadline.toISOString()).toBe(
      '2026-05-23T08:30:00.000Z',
    );
    expect(view.pastDeadlineCount).toBe(0);
    expect(view.stillOpenRecords).toEqual([]);
  });

  it('places other-date gaps that are still inside the deadline on stillOpenRecords', () => {
    const now = new Date('2026-06-02T12:00:00.000Z');
    const otherStart = new Date('2026-06-01T09:00:00.000Z');
    const view = assembleDoctorDay(
      input({
        now,
        requestedDate: DAY,
        deadlineHours: 72,
        appointments: [
          visit({
            id: 'yesterday',
            status: 'COMPLETED',
            startsAt: otherStart,
            endsAt: new Date('2026-06-01T09:30:00.000Z'),
            hasClinicalRecord: false,
          }),
          visit({
            id: 'today-gap',
            status: 'COMPLETED',
            startsAt: new Date(`${DAY}T08:00:00.000Z`),
            hasClinicalRecord: false,
          }),
        ],
      }),
    );
    expect(view.missingRecords.map((row) => row.appointmentId)).toEqual(['today-gap']);
    expect(view.stillOpenRecords.map((row) => row.appointmentId)).toEqual(['yesterday']);
    expect(view.stillOpenRecords[0]?.pastDeadline).toBe(false);
    expect(view.pastDeadlineCount).toBe(0);
    expect(view.stillOpenRecords[0]).toMatchObject({
      patientId: 'patient-yesterday',
      patientName: 'Patient yesterday',
      clinicId: 'clinic-a',
      clinicName: 'Alpha Clinic',
      status: 'COMPLETED',
    });
  });

  it('counts other-date visits past the deadline and does not list them', () => {
    const view = assembleDoctorDay(
      input({
        now: NOW,
        requestedDate: DAY,
        deadlineHours: 72,
        pastDeadlineCount: 2,
        appointments: [
          visit({
            id: 'old',
            status: 'COMPLETED',
            startsAt: new Date('2026-05-01T09:00:00.000Z'),
            endsAt: new Date('2026-05-01T09:30:00.000Z'),
            hasClinicalRecord: false,
          }),
          visit({
            id: 'older-recorded',
            status: 'COMPLETED',
            startsAt: new Date('2026-05-02T09:00:00.000Z'),
            hasClinicalRecord: true,
          }),
        ],
      }),
    );
    expect(view.stillOpenRecords).toEqual([]);
    expect(view.missingRecords).toEqual([]);
    expect(view.pastDeadlineCount).toBe(3);
    expect(view.summary.total).toBe(0);
  });

  it('orders still-open records by deadline then start', () => {
    const now = new Date('2026-06-02T12:00:00.000Z');
    const view = assembleDoctorDay(
      input({
        now,
        requestedDate: DAY,
        deadlineHours: 72,
        appointments: [
          visit({
            id: 'later-deadline',
            status: 'COMPLETED',
            startsAt: new Date('2026-06-01T08:00:00.000Z'),
            endsAt: new Date('2026-06-01T10:00:00.000Z'),
            hasClinicalRecord: false,
          }),
          visit({
            id: 'earlier-deadline',
            status: 'IN_PROGRESS',
            startsAt: new Date('2026-06-01T09:00:00.000Z'),
            endsAt: new Date('2026-06-01T09:15:00.000Z'),
            hasClinicalRecord: false,
          }),
        ],
      }),
    );
    expect(view.stillOpenRecords.map((row) => row.appointmentId)).toEqual([
      'earlier-deadline',
      'later-deadline',
    ]);
  });
});
