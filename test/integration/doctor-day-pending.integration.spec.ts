import { INestApplication } from '@nestjs/common';
import { PrismaClient, type Role } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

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
const DAY_URL = '/api/v1/dashboards/doctor/daily';
const PASSWORD = 'doctor-pending-pass-1';

function utcDaysAgo(days: number, hour: number, minute = 0): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days, hour, minute, 0),
  );
}

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

describe('doctor day missing records (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let adminToken = '';
  let doctorToken = '';
  let doctorId = '';
  let clinicId = '';
  let clinicName = '';
  const selected = utcDaysAgo(5, 12);
  const selectedDate = ymd(selected);
  let openGapId = '';
  let doneGapId = '';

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

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const admin = await provision('ADMIN', 'pending-admin@example.com', 'Pending Admin');
    adminToken = admin.token;
    const doctor = await provision('DOCTOR', 'pending-doctor@example.com', 'Pending Doctor');
    doctorToken = doctor.token;
    doctorId = doctor.id;
    const sara = await provision('PATIENT', 'pending-sara@example.com', 'Sara Adel');
    const omar = await provision('PATIENT', 'pending-omar@example.com', 'Omar Nabil');
    const lina = await provision('PATIENT', 'pending-lina@example.com', 'Lina Farid');
    const hadi = await provision('PATIENT', 'pending-hadi@example.com', 'Hadi Saleh');

    const clinic = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Pending Clinic',
        addressLine: '2 Record St',
        phone: '+201000000011',
        timezone: 'UTC',
      })
      .expect(201);
    clinicId = clinic.body.id as string;
    clinicName = clinic.body.name as string;

    async function visit(
      patientId: string,
      start: Date,
      status: 'IN_PROGRESS' | 'COMPLETED' | 'SCHEDULED' | 'CANCELLED' | 'NO_SHOW',
    ): Promise<string> {
      const created = await client.appointment.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          patientId,
          doctorId,
          clinicId,
          startsAt: start,
          endsAt: new Date(start.getTime() + 30 * 60 * 1000),
          status,
          bookedById: doctorId,
        },
      });
      return created.id;
    }

    openGapId = await visit(sara.id, utcDaysAgo(5, 8), 'IN_PROGRESS');
    doneGapId = await visit(omar.id, utcDaysAgo(5, 9), 'COMPLETED');
    const recordedId = await visit(lina.id, utcDaysAgo(5, 10), 'COMPLETED');
    await visit(hadi.id, utcDaysAgo(5, 11), 'SCHEDULED');
    await visit(sara.id, utcDaysAgo(5, 12), 'CANCELLED');
    await visit(omar.id, utcDaysAgo(5, 13), 'NO_SHOW');
    await visit(lina.id, utcDaysAgo(1, 9), 'COMPLETED');
    await visit(hadi.id, utcDaysAgo(10, 9), 'COMPLETED');

    await client.medicalRecord.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        appointmentId: recordedId,
        patientId: lina.id,
        doctorId,
        clinicId,
        chiefComplaint: 'Already recorded',
      },
    });
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('lists unfinished charting with deadlines and hides clinical content', async () => {
    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: selectedDate })
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);

    const missing = response.body.missingRecords as Array<{
      appointmentId: string;
      patientName: string;
      clinicName: string;
      startsAt: string;
      status: string;
      recordingDeadline: string;
      pastDeadline: boolean;
    }>;
    expect(missing.map((row) => row.appointmentId)).toEqual([openGapId, doneGapId]);
    expect(missing.every((row) => row.pastDeadline)).toBe(true);
    expect(missing[0]).toMatchObject({
      patientName: 'Sara Adel',
      clinicName,
      status: 'IN_PROGRESS',
    });
    expect(missing[0]?.recordingDeadline).toEqual(expect.any(String));
    expect(missing[1]).toMatchObject({ patientName: 'Omar Nabil', status: 'COMPLETED' });

    const stillOpen = response.body.stillOpenRecords as Array<{
      appointmentId: string;
      pastDeadline: boolean;
    }>;
    expect(stillOpen).toHaveLength(1);
    expect(stillOpen[0]?.pastDeadline).toBe(false);
    expect(response.body.pastDeadlineCount).toBe(1);
    expect(JSON.stringify(missing)).not.toContain(stillOpen[0]?.appointmentId);

    const text = JSON.stringify(response.body);
    expect(text).not.toContain('chiefComplaint');
    expect(text).not.toContain('diagnosis');
    expect(text).not.toContain('clinicalNotes');
    expect(text).not.toContain('vitals');
    expect(text).not.toContain('prescription');
  });

  it('drops a visit from both charting lists after the record is created', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/appointments/${openGapId}/late-entry-grant`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Dashboard pending-record check' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/medical-records')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ appointmentId: openGapId, chiefComplaint: 'Recorded from the day list' })
      .expect(201);

    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: selectedDate })
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    const text = JSON.stringify({
      missing: response.body.missingRecords,
      stillOpen: response.body.stillOpenRecords,
    });
    expect(text).not.toContain(openGapId);
    expect(
      response.body.missingRecords.map((row: { appointmentId: string }) => row.appointmentId),
    ).toEqual([doneGapId]);
  });
});
