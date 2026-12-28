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
const CLINICS_URL = '/api/v1/clinics';
const PASSWORD = 'available-slots-pass-1';
const TZ = 'Africa/Cairo';

/** Monday within the default 90-day booking horizon. */
const SLOT_DATE = upcomingMonday(0);

const ROLE_EMAILS: Readonly<Record<'ADMIN' | 'DOCTOR' | 'PATIENT', string>> = {
  ADMIN: 'slots-admin@example.com',
  DOCTOR: 'slots-doctor@example.com',
  PATIENT: 'slots-patient@example.com',
};

function profileFor(role: Role): { fullName: string; phone?: string; specialty?: string } {
  switch (role) {
    case 'PATIENT':
      return { fullName: 'Slots Patient', phone: '+201234567892' };
    case 'DOCTOR':
      return { fullName: 'Slots Doctor', specialty: 'Physiotherapy' };
    default:
      return { fullName: `Slots ${role}` };
  }
}

function addUtcDays(yyyyMmDd: string, days: number): string {
  const instant = new Date(`${yyyyMmDd}T00:00:00.000Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

/**
 * Quickstart Scenario 2 — discovering bookable slots (US2).
 */
describe('available slots — US2 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  const tokens = new Map<'ADMIN' | 'DOCTOR' | 'PATIENT', string>();
  let doctorId = '';
  let patientId = '';
  let clinicAId = '';
  let clinicBId = '';

  async function provisionAndLogin(role: 'ADMIN' | 'DOCTOR' | 'PATIENT'): Promise<void> {
    const users = app.get(UsersService);
    const provisioned = await users.provisionAccount({
      tenantId: DEFAULT_TENANT_ID,
      email: ROLE_EMAILS[role],
      password: PASSWORD,
      role,
      profile: profileFor(role),
    });
    if (role === 'DOCTOR') {
      doctorId = provisioned.id;
    }
    if (role === 'PATIENT') {
      patientId = provisioned.id;
    }
    const response = await request(app.getHttpServer())
      .post(LOGIN_URL)
      .send({ email: ROLE_EMAILS[role], password: PASSWORD, tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(200);
    tokens.set(role, response.body.tokens.accessToken as string);
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    for (const role of ['ADMIN', 'DOCTOR', 'PATIENT'] as const) {
      await provisionAndLogin(role);
    }

    const adminToken = tokens.get('ADMIN') ?? '';
    const clinicA = await request(app.getHttpServer())
      .post(CLINICS_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Slots Clinic A',
        addressLine: '1 Nile St',
        phone: '+201000000010',
        timezone: TZ,
      })
      .expect(201);
    clinicAId = clinicA.body.id as string;

    const clinicB = await request(app.getHttpServer())
      .post(CLINICS_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Slots Clinic B',
        addressLine: '2 Nile St',
        phone: '+201000000011',
        timezone: TZ,
      })
      .expect(201);
    clinicBId = clinicB.body.id as string;

    const doctorToken = tokens.get('DOCTOR') ?? '';
    for (const clinicId of [clinicAId, clinicBId]) {
      await request(app.getHttpServer())
        .post('/api/v1/doctors/me/schedule')
        .set('Authorization', `Bearer ${doctorToken}`)
        .send({
          clinicId,
          weekday: 'MONDAY',
          startMinute: 540,
          endMinute: 720,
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

  it('returns [] with 200 when the day is fully covered by time off', async () => {
    const doctorToken = tokens.get('DOCTOR') ?? '';
    const dayStart = localMinutesToInstant(SLOT_DATE, 0, TZ);
    const dayEnd = localMinutesToInstant(addUtcDays(SLOT_DATE, 1), 0, TZ);

    await request(app.getHttpServer())
      .post('/api/v1/doctors/me/time-off')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        startsAt: dayStart.toISOString(),
        endsAt: dayEnd.toISOString(),
        reason: 'Full day leave',
      })
      .expect(201);

    const patientToken = tokens.get('PATIENT') ?? '';
    const response = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: SLOT_DATE, clinicId: clinicAId })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    expect(response.body).toMatchObject({
      doctorId,
      clinicId: clinicAId,
      date: SLOT_DATE,
      timezone: TZ,
      slotMinutes: 30,
      slots: [],
    });

    await client.doctorTimeOff.deleteMany({ where: { doctorId } });
  });

  it('excludes time committed at clinic B when querying clinic A', async () => {
    const bookedStart = localMinutesToInstant(SLOT_DATE, 600, TZ); // 10:00 local
    const bookedEnd = localMinutesToInstant(SLOT_DATE, 630, TZ);

    await client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId,
        doctorId,
        clinicId: clinicBId,
        bookedById: patientId,
        startsAt: bookedStart,
        endsAt: bookedEnd,
        status: 'SCHEDULED',
        updatedAt: new Date(),
      },
    });

    const patientToken = tokens.get('PATIENT') ?? '';
    const response = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: SLOT_DATE, clinicId: clinicAId })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    const localStarts = (response.body.slots as { localStart: string }[]).map((s) => s.localStart);
    expect(localStarts).toEqual(['09:00', '09:30', '10:30', '11:00', '11:30']);
    expect(localStarts).not.toContain('10:00');
  });

  it('rejects a past date and a date beyond the 90-day horizon with 400', async () => {
    const patientToken = tokens.get('PATIENT') ?? '';

    const past = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: '2020-01-01', clinicId: clinicAId })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(400);

    expect(past.body.error).toBe('VALIDATION_ERROR');
    expect(past.body.message).toEqual(expect.arrayContaining(['Date must not be in the past']));

    const today = new Date().toISOString().slice(0, 10);
    const beyond = addUtcDays(today, 91);

    const horizon = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: beyond, clinicId: clinicAId })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(400);

    expect(horizon.body.error).toBe('VALIDATION_ERROR');
    expect(horizon.body.message).toEqual(
      expect.arrayContaining(['Date is beyond the booking horizon']),
    );
  });

  it('lists slots for a full 8-hour day with a year of history within 3 seconds (SC-009)', async () => {
    const adminToken = tokens.get('ADMIN') ?? '';
    const patientToken = tokens.get('PATIENT') ?? '';

    const perfClinic = await request(app.getHttpServer())
      .post(CLINICS_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Perf Slots Clinic ${Date.now()}`,
        addressLine: 'Perf St',
        phone: '+201000000088',
        timezone: TZ,
      })
      .expect(201);
    const perfClinicId = perfClinic.body.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/doctors/${doctorId}/schedule`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        clinicId: perfClinicId,
        weekday: 'TUESDAY',
        startMinute: 480,
        endMinute: 960,
        slotMinutes: 30,
      })
      .expect(201);

    const historyRows = [];
    for (let week = 0; week < 52; week++) {
      const day = new Date(Date.UTC(2025, 0, 7)); // Tuesday
      day.setUTCDate(day.getUTCDate() + week * 7);
      const date = day.toISOString().slice(0, 10);
      historyRows.push({
        tenantId: DEFAULT_TENANT_ID,
        patientId,
        doctorId,
        clinicId: perfClinicId,
        startsAt: localMinutesToInstant(date, 480, TZ),
        endsAt: localMinutesToInstant(date, 510, TZ),
        status: 'COMPLETED' as const,
        bookedById: patientId,
        updatedAt: new Date(),
      });
    }
    await client.appointment.createMany({ data: historyRows });

    const queryDate = addUtcDays(SLOT_DATE, 1);
    const started = Date.now();
    const response = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: queryDate, clinicId: perfClinicId })
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const elapsedMs = Date.now() - started;

    expect(response.body.slots.length).toBe(16);
    expect(elapsedMs).toBeLessThan(3_000);
  });
});
