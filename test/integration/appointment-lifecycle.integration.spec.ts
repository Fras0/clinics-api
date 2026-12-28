import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Role } from '@prisma/client';
import request from 'supertest';

import { localMinutesToInstant } from '../../src/common/time/clinic-time';
import { upcomingMonday } from './helpers/horizon-dates';
import { UsersService } from '../../src/modules/users/users.service';
import {
  DEFAULT_TENANT_ID,
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const LOGIN_URL = '/api/v1/auth/login';
const APPOINTMENTS_URL = '/api/v1/appointments';
const PASSWORD = 'lifecycle-pass-1';
const TIMEZONE = 'Africa/Cairo';
/** Mondays inside the default 90-day booking horizon. */
const DATE_A = upcomingMonday(0);
const DATE_B = upcomingMonday(1);
const DATE_C = upcomingMonday(2);

/**
 * Quickstart Scenario 5 — lifecycle, history, and cutoff (US4).
 */
describe('appointment lifecycle — US4 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  const tokens = new Map<string, string>();
  let doctorId = '';
  let otherDoctorId = '';
  let patientId = '';
  let receptionistId = '';
  let clinicId = '';
  let adminToken = '';

  async function provision(role: Role, email: string): Promise<{ id: string; token: string }> {
    const users = app.get(UsersService);
    const profile =
      role === 'PATIENT'
        ? { fullName: email, phone: '+201234567890' }
        : role === 'DOCTOR'
          ? { fullName: email, specialty: 'Physiotherapy' }
          : { fullName: email };
    const provisioned = await users.provisionAccount({
      tenantId: DEFAULT_TENANT_ID,
      email,
      password: PASSWORD,
      role,
      profile,
    });
    const response = await request(app.getHttpServer())
      .post(LOGIN_URL)
      .send({ email, password: PASSWORD, tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(200);
    const token = response.body.tokens.accessToken as string;
    tokens.set(email, token);
    return { id: provisioned.id, token };
  }

  async function bookAsPatient(startsAt: Date): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${tokens.get('life-patient@example.com')}`)
      .send({
        doctorId,
        clinicId,
        startsAt: startsAt.toISOString(),
      })
      .expect(201);
    return response.body.id as string;
  }

  async function seedNearAppointment(opts: {
    startsAt: Date;
    endsAt: Date;
    status?: 'SCHEDULED' | 'IN_PROGRESS';
  }): Promise<string> {
    const row = await client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId,
        doctorId,
        clinicId,
        startsAt: opts.startsAt,
        endsAt: opts.endsAt,
        status: opts.status ?? 'SCHEDULED',
        bookedById: patientId,
      },
    });
    await client.appointmentEvent.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        appointmentId: row.id,
        type: 'BOOKED',
        actorId: patientId,
        actorRole: 'PATIENT',
        fromStatus: null,
        toStatus: 'SCHEDULED',
      },
    });
    return row.id;
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const admin = await provision('ADMIN', 'life-admin@example.com');
    adminToken = admin.token;
    const doctor = await provision('DOCTOR', 'life-doctor@example.com');
    doctorId = doctor.id;
    const otherDoctor = await provision('DOCTOR', 'life-doctor-b@example.com');
    otherDoctorId = otherDoctor.id;
    const patient = await provision('PATIENT', 'life-patient@example.com');
    patientId = patient.id;
    const receptionist = await provision('RECEPTIONIST', 'life-receptionist@example.com');
    receptionistId = receptionist.id;

    const clinic = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Lifecycle Clinic',
        addressLine: '2 Nile St',
        phone: '+201000000020',
        timezone: TIMEZONE,
      })
      .expect(201);
    clinicId = clinic.body.id as string;

    await request(app.getHttpServer())
      .put(`/api/v1/receptionists/${receptionistId}/clinics`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ clinicIds: [clinicId] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/doctors/${doctorId}/schedule`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        clinicId,
        weekday: 'MONDAY',
        startMinute: 540,
        endMinute: 720,
        slotMinutes: 30,
      })
      .expect(201);
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('reschedules to another open slot, frees the old time, and rejects immutable fields', async () => {
    const oldStart = localMinutesToInstant(DATE_A, 540, TIMEZONE);
    const newStart = localMinutesToInstant(DATE_A, 570, TIMEZONE);
    const appointmentId = await bookAsPatient(oldStart);

    const moved = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${tokens.get('life-patient@example.com')}`)
      .send({ startsAt: newStart.toISOString() })
      .expect(200);

    expect(moved.body.startsAt).toBe(newStart.toISOString());
    expect(moved.body.status).toBe('SCHEDULED');

    const slots = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: DATE_A, clinicId })
      .set('Authorization', `Bearer ${tokens.get('life-patient@example.com')}`)
      .expect(200);

    const starts = (slots.body.slots as { startsAt: string }[]).map((s) => s.startsAt);
    expect(starts).toContain(oldStart.toISOString());
    expect(starts).not.toContain(newStart.toISOString());

    const immutable = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${tokens.get('life-patient@example.com')}`)
      .send({
        startsAt: localMinutesToInstant(DATE_A, 600, TIMEZONE).toISOString(),
        doctorId: otherDoctorId,
      })
      .expect(400);

    expect(immutable.body.error).toBe('VALIDATION_ERROR');
    expect(immutable.body.message).toBe(
      'Only the time can be rescheduled. Cancel and book again to change doctor or clinic.',
    );
  });

  it('cancels as the patient with a reason and returns the slot to availability', async () => {
    const startsAt = localMinutesToInstant(DATE_B, 540, TIMEZONE);
    const appointmentId = await bookAsPatient(startsAt);

    const cancelled = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/cancel`)
      .set('Authorization', `Bearer ${tokens.get('life-patient@example.com')}`)
      .send({ reason: 'Patient travelling' })
      .expect(200);

    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'Patient travelling',
    });

    const slots = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: DATE_B, clinicId })
      .set('Authorization', `Bearer ${tokens.get('life-patient@example.com')}`)
      .expect(200);

    const starts = (slots.body.slots as { startsAt: string }[]).map((s) => s.startsAt);
    expect(starts).toContain(startsAt.toISOString());
  });

  it('allows doctor and receptionist cancel inside the patient cutoff; patient is refused', async () => {
    const now = Date.now();
    const startsAt = new Date(now + 30 * 60_000);
    const endsAt = new Date(startsAt.getTime() + 30 * 60_000);

    const doctorCancelId = await seedNearAppointment({ startsAt, endsAt });
    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${doctorCancelId}/cancel`)
      .set('Authorization', `Bearer ${tokens.get('life-doctor@example.com')}`)
      .send({ reason: 'Doctor emergency' })
      .expect(200);

    const patientCancelId = await seedNearAppointment({
      startsAt: new Date(now + 45 * 60_000),
      endsAt: new Date(now + 75 * 60_000),
    });
    const patientDenied = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${patientCancelId}/cancel`)
      .set('Authorization', `Bearer ${tokens.get('life-patient@example.com')}`)
      .send({ reason: 'Changed mind' })
      .expect(403);
    expect(patientDenied.body.error).toBe('FORBIDDEN');
    expect(patientDenied.body.message).toBe(
      'This appointment can no longer be changed online. Please contact the clinic.',
    );

    const receptionistCancelId = await seedNearAppointment({
      startsAt: new Date(now + 50 * 60_000),
      endsAt: new Date(now + 80 * 60_000),
    });
    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${receptionistCancelId}/cancel`)
      .set('Authorization', `Bearer ${tokens.get('life-receptionist@example.com')}`)
      .send({ reason: 'Clinic closed early' })
      .expect(200);
  });

  it('progresses SCHEDULED → IN_PROGRESS → COMPLETED and rejects cancel while IN_PROGRESS', async () => {
    const startsAt = localMinutesToInstant(DATE_C, 540, TIMEZONE);
    const appointmentId = await bookAsPatient(startsAt);
    const doctorToken = tokens.get('life-doctor@example.com') ?? '';

    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);

    const cancelWhileOpen = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/cancel`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ reason: 'Abort' })
      .expect(409);
    expect(cancelWhileOpen.body.error).toBe('CONFLICT');
    expect(cancelWhileOpen.body.message).toBe(
      'This appointment cannot move to the requested state.',
    );

    const completed = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'COMPLETED' })
      .expect(200);
    expect(completed.body.status).toBe('COMPLETED');
  });

  it('rejects NO_SHOW before endsAt and allows it after', async () => {
    const doctorToken = tokens.get('life-doctor@example.com') ?? '';
    const now = Date.now();

    const earlyId = await seedNearAppointment({
      startsAt: new Date(now - 10 * 60_000),
      endsAt: new Date(now + 20 * 60_000),
    });
    const tooEarly = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${earlyId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'NO_SHOW' })
      .expect(400);
    expect(tooEarly.body.error).toBe('VALIDATION_ERROR');
    expect(tooEarly.body.message).toBe(
      'An appointment cannot be marked as a no-show before it ends.',
    );

    const lateId = await seedNearAppointment({
      startsAt: new Date(now - 60 * 60_000),
      endsAt: new Date(now - 30 * 60_000),
    });
    const marked = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${lateId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'NO_SHOW' })
      .expect(200);
    expect(marked.body.status).toBe('NO_SHOW');
  });

  it('returns one ordered history event per change with actor and role', async () => {
    const oldStart = localMinutesToInstant(DATE_C, 570, TIMEZONE);
    const newStart = localMinutesToInstant(DATE_C, 600, TIMEZONE);
    const appointmentId = await bookAsPatient(oldStart);
    const patientToken = tokens.get('life-patient@example.com') ?? '';

    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ startsAt: newStart.toISOString() })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/cancel`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ reason: 'No longer needed' })
      .expect(200);

    const history = await request(app.getHttpServer())
      .get(`${APPOINTMENTS_URL}/${appointmentId}/history`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    expect(history.body.appointmentId).toBe(appointmentId);
    expect(history.body.events).toHaveLength(3);
    expect(history.body.events.map((e: { type: string }) => e.type)).toEqual([
      'BOOKED',
      'RESCHEDULED',
      'CANCELLED',
    ]);
    expect(history.body.events[0]).toMatchObject({
      actorId: patientId,
      actorRole: 'PATIENT',
      toStatus: 'SCHEDULED',
    });
    expect(history.body.events[1]).toMatchObject({
      type: 'RESCHEDULED',
      fromStartsAt: oldStart.toISOString(),
      toStartsAt: newStart.toISOString(),
      actorRole: 'PATIENT',
    });
    expect(history.body.events[2]).toMatchObject({
      type: 'CANCELLED',
      reason: 'No longer needed',
      toStatus: 'CANCELLED',
    });

    const occurredAt = history.body.events.map((e: { occurredAt: string }) => e.occurredAt);
    expect([...occurredAt].sort()).toEqual(occurredAt);
  });
});
