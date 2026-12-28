import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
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
const PASSWORD = 'access-pass-1';
const TIMEZONE = 'Africa/Cairo';
/** First Monday inside the default 90-day booking horizon. */
const BASE_MONDAY = upcomingMonday(0);

/**
 * Quickstart Scenario 6 — scope, non-disclosure, and paging (US4).
 */
describe('appointment access — US4 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  const tokens = new Map<string, string>();
  let doctorId = '';
  let otherDoctorId = '';
  let patientAId = '';
  let receptionistId = '';
  let clinicAId = '';
  let clinicBId = '';
  let adminToken = '';
  let appointmentAId = '';

  async function provision(role: Role, email: string): Promise<{ id: string; token: string }> {
    const users = app.get(UsersService);
    const profile =
      role === 'PATIENT'
        ? { fullName: email, phone: '+201234567891' }
        : role === 'DOCTOR'
          ? { fullName: email, specialty: 'Orthopedics' }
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

  /** Next Mondays after BASE_MONDAY (inclusive), YYYY-MM-DD. */
  function mondayOffset(weeks: number): string {
    const d = new Date(`${BASE_MONDAY}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + weeks * 7);
    return d.toISOString().slice(0, 10);
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const admin = await provision('ADMIN', 'access-admin@example.com');
    adminToken = admin.token;
    const doctor = await provision('DOCTOR', 'access-doctor@example.com');
    doctorId = doctor.id;
    const otherDoctor = await provision('DOCTOR', 'access-doctor-b@example.com');
    otherDoctorId = otherDoctor.id;
    const patientA = await provision('PATIENT', 'access-patient-a@example.com');
    patientAId = patientA.id;
    await provision('PATIENT', 'access-patient-b@example.com');
    const receptionist = await provision('RECEPTIONIST', 'access-receptionist@example.com');
    receptionistId = receptionist.id;

    const clinicA = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Access Clinic A',
        addressLine: '10 Nile St',
        phone: '+201000000030',
        timezone: TIMEZONE,
      })
      .expect(201);
    clinicAId = clinicA.body.id as string;

    const clinicB = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Access Clinic B',
        addressLine: '20 Nile St',
        phone: '+201000000031',
        timezone: TIMEZONE,
      })
      .expect(201);
    clinicBId = clinicB.body.id as string;

    // Receptionist starts unassigned.
    await request(app.getHttpServer())
      .post(`/api/v1/doctors/${doctorId}/schedule`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        clinicId: clinicAId,
        weekday: 'MONDAY',
        startMinute: 540,
        endMinute: 780,
        slotMinutes: 30,
      })
      .expect(201);

    const booked = await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${tokens.get('access-patient-a@example.com')}`)
      .send({
        doctorId,
        clinicId: clinicAId,
        startsAt: localMinutesToInstant(mondayOffset(1), 540, TIMEZONE).toISOString(),
      })
      .expect(201);
    appointmentAId = booked.body.id as string;
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('returns 404 for another patient and for a random uuid (non-disclosure)', async () => {
    const patientBToken = tokens.get('access-patient-b@example.com') ?? '';
    const other = await request(app.getHttpServer())
      .get(`${APPOINTMENTS_URL}/${appointmentAId}`)
      .set('Authorization', `Bearer ${patientBToken}`)
      .expect(404);
    expect(other.body.error).toBe('NOT_FOUND');
    expect(other.body.message).toBe('Appointment not found.');

    const missing = await request(app.getHttpServer())
      .get(`${APPOINTMENTS_URL}/${randomUUID()}`)
      .set('Authorization', `Bearer ${patientBToken}`)
      .expect(404);
    expect(missing.body).toMatchObject({
      error: 'NOT_FOUND',
      message: 'Appointment not found.',
    });
  });

  it('returns 404 for an unassigned receptionist, then succeeds after assignment', async () => {
    const token = tokens.get('access-receptionist@example.com') ?? '';

    const denied = await request(app.getHttpServer())
      .get(`${APPOINTMENTS_URL}/${appointmentAId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
    expect(denied.body.message).toBe('Appointment not found.');

    await request(app.getHttpServer())
      .put(`/api/v1/receptionists/${receptionistId}/clinics`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ clinicIds: [clinicAId] })
      .expect(200);

    await request(app.getHttpServer())
      .get(`${APPOINTMENTS_URL}/${appointmentAId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Clinic B assignment alone must not open clinic A (re-check with only B).
    await request(app.getHttpServer())
      .put(`/api/v1/receptionists/${receptionistId}/clinics`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ clinicIds: [clinicBId] })
      .expect(200);

    await request(app.getHttpServer())
      .get(`${APPOINTMENTS_URL}/${appointmentAId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .put(`/api/v1/receptionists/${receptionistId}/clinics`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ clinicIds: [clinicAId] })
      .expect(200);
  });

  it('returns 403 when a non-assigned doctor attempts a status change', async () => {
    const response = await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentAId}/status`)
      .set('Authorization', `Bearer ${tokens.get('access-doctor-b@example.com')}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(403);

    expect(response.body.error).toBe('FORBIDDEN');
    expect(response.body.message).toBe('You do not have permission to perform this action');
    void otherDoctorId;
  });

  it('rejects pageSize=250 and accepts pageSize=100', async () => {
    const token = tokens.get('access-patient-a@example.com') ?? '';

    const overCap = await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .query({ pageSize: 250 })
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
    expect(overCap.body.error).toBe('VALIDATION_ERROR');
    expect(overCap.body.message).toEqual(expect.arrayContaining(['Page size must not exceed 100']));

    await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .query({ pageSize: 100 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('requires from/to for RECEPTIONIST and ADMIN; patients and doctors may omit', async () => {
    const receptionistToken = tokens.get('access-receptionist@example.com') ?? '';
    const doctorToken = tokens.get('access-doctor@example.com') ?? '';
    const patientToken = tokens.get('access-patient-a@example.com') ?? '';

    const staffMissing = await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .expect(400);
    expect(staffMissing.body.error).toBe('VALIDATION_ERROR');
    expect(staffMissing.body.message).toEqual(
      expect.arrayContaining(['from and to date parameters are required']),
    );

    const adminMissing = await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    expect(adminMissing.body.message).toEqual(
      expect.arrayContaining(['from and to date parameters are required']),
    );

    await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
  });

  it('pages patient appointments by startsAt with correct total and no gaps', async () => {
    const patientToken = tokens.get('access-patient-a@example.com') ?? '';

    // Seed 24 more appointments across Mondays (25 total including appointmentA).
    const creates = [];
    for (let i = 0; i < 24; i += 1) {
      const week = 2 + Math.floor(i / 8);
      const slotIndex = i % 8;
      const startMinute = 540 + slotIndex * 30;
      const date = mondayOffset(week);
      const startsAt = localMinutesToInstant(date, startMinute, TIMEZONE);
      const endsAt = localMinutesToInstant(date, startMinute + 30, TIMEZONE);
      creates.push(
        client.appointment.create({
          data: {
            tenantId: DEFAULT_TENANT_ID,
            patientId: patientAId,
            doctorId,
            clinicId: clinicAId,
            startsAt,
            endsAt,
            status: 'SCHEDULED',
            bookedById: patientAId,
          },
        }),
      );
    }
    await Promise.all(creates);

    const page1 = await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .query({ page: 1, pageSize: 20 })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    expect(page1.body.total).toBeGreaterThanOrEqual(25);
    expect(page1.body.items).toHaveLength(20);
    expect(page1.body.page).toBe(1);
    expect(page1.body.pageSize).toBe(20);

    const page2 = await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .query({ page: 2, pageSize: 20 })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    expect(page2.body.total).toBe(page1.body.total);
    expect(page2.body.items.length).toBeGreaterThan(0);

    const allIds = [
      ...(page1.body.items as { id: string; startsAt: string }[]),
      ...(page2.body.items as { id: string; startsAt: string }[]),
    ];
    const ids = allIds.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);

    const starts = allIds.map((a) => a.startsAt);
    expect([...starts].sort()).toEqual(starts);
  });

  it('pages a patient with five years of visits within 3 seconds (SC-010)', async () => {
    const patientToken = tokens.get('access-patient-a@example.com') ?? '';

    const rows = [];
    for (let week = 0; week < 260; week++) {
      const day = new Date(Date.UTC(2021, 0, 4)); // Monday
      day.setUTCDate(day.getUTCDate() + week * 7);
      const date = day.toISOString().slice(0, 10);
      rows.push({
        tenantId: DEFAULT_TENANT_ID,
        patientId: patientAId,
        doctorId,
        clinicId: clinicAId,
        startsAt: localMinutesToInstant(date, 600, TIMEZONE),
        endsAt: localMinutesToInstant(date, 630, TIMEZONE),
        status: 'COMPLETED' as const,
        bookedById: patientAId,
        updatedAt: new Date(),
      });
    }
    await client.appointment.createMany({ data: rows });

    const started = Date.now();
    const page = await request(app.getHttpServer())
      .get(APPOINTMENTS_URL)
      .query({ page: 1, pageSize: 20 })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const elapsedMs = Date.now() - started;

    expect(page.body.total).toBeGreaterThanOrEqual(260);
    expect(page.body.items.length).toBe(20);
    expect(elapsedMs).toBeLessThan(3_000);
  });
});
