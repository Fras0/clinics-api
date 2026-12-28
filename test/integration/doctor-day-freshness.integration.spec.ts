import { INestApplication } from '@nestjs/common';
import { PrismaClient, type Role } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

import { localMinutesToInstant } from '../../src/common/time/clinic-time';
import { UsersService } from '../../src/modules/users/users.service';
import { upcomingMonday } from './helpers/horizon-dates';
import {
  DEFAULT_TENANT_ID,
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const LOGIN_URL = '/api/v1/auth/login';
const DAY_URL = '/api/v1/dashboards/doctor/daily';
const APPOINTMENTS_URL = '/api/v1/appointments';
const PASSWORD = 'doctor-fresh-pass-1';
const TIMEZONE = 'Africa/Cairo';
const BOOK_DATE = upcomingMonday(1);

describe('doctor day freshness (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let adminToken = '';
  let doctorToken = '';
  let doctorId = '';
  let doctorBId = '';
  let patientToken = '';
  let patientBToken = '';
  let clinicId = '';
  let firstId = '';
  let secondId = '';

  async function provision(
    role: Role,
    email: string,
    fullName: string,
  ): Promise<{ id: string; token: string }> {
    const users = app.get(UsersService);
    const profile =
      role === 'PATIENT'
        ? { fullName, phone: '+201234567890' }
        : role === 'DOCTOR'
          ? { fullName, specialty: 'General Practice' }
          : { fullName };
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
    return { id: provisioned.id, token: response.body.tokens.accessToken as string };
  }

  async function readDay(
    token: string,
  ): Promise<{ generatedAt: string; body: Record<string, unknown> }> {
    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: BOOK_DATE })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return {
      generatedAt: response.body.generatedAt as string,
      body: response.body as Record<string, unknown>,
    };
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const admin = await provision('ADMIN', 'fresh-admin@example.com', 'Fresh Admin');
    adminToken = admin.token;
    const doctor = await provision('DOCTOR', 'fresh-doctor@example.com', 'Fresh Doctor');
    doctorToken = doctor.token;
    doctorId = doctor.id;
    const doctorB = await provision('DOCTOR', 'fresh-doctor-b@example.com', 'Fresh Other');
    doctorBId = doctorB.id;
    const patient = await provision('PATIENT', 'fresh-patient@example.com', 'Fresh Patient');
    patientToken = patient.token;
    const patientB = await provision('PATIENT', 'fresh-patient-b@example.com', 'Fresh Patient B');
    patientBToken = patientB.token;
    const receptionist = await provision('RECEPTIONIST', 'fresh-desk@example.com', 'Fresh Desk');

    const clinic = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Fresh Clinic',
        addressLine: '3 Queue St',
        phone: '+201000000012',
        timezone: TIMEZONE,
      })
      .expect(201);
    clinicId = clinic.body.id as string;
    await request(app.getHttpServer())
      .put(`/api/v1/receptionists/${receptionist.id}/clinics`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ clinicIds: [clinicId] })
      .expect(200);

    for (const id of [doctorId, doctorBId]) {
      await request(app.getHttpServer())
        .post(`/api/v1/doctors/${id}/schedule`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          clinicId,
          weekday: 'MONDAY',
          startMinute: 540,
          endMinute: 1020,
          slotMinutes: 30,
        })
        .expect(201);
    }
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('reuses a copy until a visit or a new clinical record changes the day', async () => {
    const book = async (token: string, doctor: string, minute: number): Promise<string> => {
      const response = await request(app.getHttpServer())
        .post(APPOINTMENTS_URL)
        .set('Authorization', `Bearer ${token}`)
        .send({
          doctorId: doctor,
          clinicId,
          startsAt: localMinutesToInstant(BOOK_DATE, minute, TIMEZONE).toISOString(),
        })
        .expect(201);
      return response.body.id as string;
    };

    firstId = await book(patientToken, doctorId, 540);
    const first = await readDay(doctorToken);
    const second = await readDay(doctorToken);
    expect(second.generatedAt).toBe(first.generatedAt);

    secondId = await book(patientToken, doctorId, 570);
    const afterBook = await readDay(doctorToken);
    expect(afterBook.generatedAt).not.toBe(first.generatedAt);
    expect((afterBook.body['summary'] as { total: number }).total).toBe(2);

    const movedTo = localMinutesToInstant(BOOK_DATE, 600, TIMEZONE);
    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${secondId}/reschedule`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ startsAt: movedTo.toISOString() })
      .expect(200);
    const afterMove = await readDay(doctorToken);
    expect(afterMove.generatedAt).not.toBe(afterBook.generatedAt);
    const upcoming = afterMove.body['upcomingAppointments'] as Array<{
      appointmentId: string;
      startsAt: string;
    }>;
    expect(upcoming.find((row) => row.appointmentId === secondId)?.startsAt).toBe(
      movedTo.toISOString(),
    );

    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${firstId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    const afterStatus = await readDay(doctorToken);
    expect(afterStatus.generatedAt).not.toBe(afterMove.generatedAt);
    expect((afterStatus.body['summary'] as { inProgress: number }).inProgress).toBe(1);
    expect(
      (afterStatus.body['currentAppointment'] as { appointmentId: string }).appointmentId,
    ).toBe(firstId);

    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${secondId}/cancel`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ reason: 'Patient asked to cancel' })
      .expect(200);
    const afterCancel = await readDay(doctorToken);
    expect(afterCancel.generatedAt).not.toBe(afterStatus.generatedAt);
    expect((afterCancel.body['summary'] as { cancelled: number }).cancelled).toBe(1);
    expect(JSON.stringify(afterCancel.body['upcomingAppointments'])).not.toContain(secondId);

    const beforeOther = afterCancel.generatedAt;
    await book(patientBToken, doctorBId, 540);
    const afterOther = await readDay(doctorToken);
    expect(afterOther.generatedAt).toBe(beforeOther);
    expect(afterOther.body['summary']).toEqual(afterCancel.body['summary']);

    await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId,
        clinicId,
        startsAt: localMinutesToInstant(BOOK_DATE, 540, TIMEZONE).toISOString(),
      })
      .expect(409);
    const afterRollback = await readDay(doctorToken);
    expect(afterRollback.generatedAt).toBe(beforeOther);

    const created = await request(app.getHttpServer())
      .post('/api/v1/medical-records')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ appointmentId: firstId, chiefComplaint: 'Opened from the queue' })
      .expect(201);
    const recordId = created.body.id as string;
    const afterRecord = await readDay(doctorToken);
    expect(afterRecord.generatedAt).not.toBe(beforeOther);
    expect(
      (afterRecord.body['currentAppointment'] as { hasClinicalRecord: boolean }).hasClinicalRecord,
    ).toBe(true);
    expect(JSON.stringify(afterRecord.body['missingRecords'])).not.toContain(firstId);

    await request(app.getHttpServer())
      .patch(`/api/v1/medical-records/${recordId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ chiefComplaint: 'Amended wording' })
      .expect(200);
    const afterAmend = await readDay(doctorToken);
    expect(afterAmend.generatedAt).toBe(afterRecord.generatedAt);

    await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${recordId}/addenda`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ body: 'Added a note' })
      .expect(201);
    const afterAddendum = await readDay(doctorToken);
    expect(afterAddendum.generatedAt).toBe(afterRecord.generatedAt);
  });
});
