import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Role } from '@prisma/client';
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
const CLINICS_URL = '/api/v1/clinics';
const PASSWORD = 'clinics-schedules-pass-1';

const ROLE_EMAILS: Readonly<Record<'ADMIN' | 'DOCTOR' | 'PATIENT', string>> = {
  ADMIN: 'sched-admin@example.com',
  DOCTOR: 'sched-doctor@example.com',
  PATIENT: 'sched-patient@example.com',
};

function profileFor(role: Role): { fullName: string; phone?: string; specialty?: string } {
  switch (role) {
    case 'PATIENT':
      return { fullName: 'Sched Patient', phone: '+201234567891' };
    case 'DOCTOR':
      return { fullName: 'Sched Doctor', specialty: 'Physiotherapy' };
    default:
      return { fullName: `Sched ${role}` };
  }
}

/**
 * Quickstart Scenario 1 — clinic locations and doctor availability (US1).
 */
describe('clinics & schedules — US1 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  const tokens = new Map<'ADMIN' | 'DOCTOR' | 'PATIENT', string>();
  let doctorId = '';
  let patientId = '';
  let clinicId = '';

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
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('ADMIN creates a clinic; PATIENT can list it', async () => {
    const adminToken = tokens.get('ADMIN') ?? '';
    const createResponse = await request(app.getHttpServer())
      .post(CLINICS_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Maadi Physio Center',
        addressLine: '12 Nile St, Maadi',
        phone: '+201000000001',
        timezone: 'Africa/Cairo',
      })
      .expect(201);

    expect(createResponse.body).toMatchObject({
      name: 'Maadi Physio Center',
      addressLine: '12 Nile St, Maadi',
      phone: '+201000000001',
      timezone: 'Africa/Cairo',
      isActive: true,
    });
    expect(typeof createResponse.body.id).toBe('string');
    clinicId = createResponse.body.id as string;

    const patientToken = tokens.get('PATIENT') ?? '';
    const listResponse = await request(app.getHttpServer())
      .get(CLINICS_URL)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    expect(listResponse.body.page).toBe(1);
    expect(listResponse.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: clinicId,
          name: 'Maadi Physio Center',
          timezone: 'Africa/Cairo',
        }),
      ]),
    );
  });

  it('DOCTOR publishes a Monday window with derived slotCount 8', async () => {
    const doctorToken = tokens.get('DOCTOR') ?? '';
    const response = await request(app.getHttpServer())
      .post('/api/v1/doctors/me/schedule')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        clinicId,
        weekday: 'MONDAY',
        startMinute: 540,
        endMinute: 780,
        slotMinutes: 30,
      })
      .expect(201);

    expect(response.body).toMatchObject({
      doctorId,
      clinicId,
      weekday: 'MONDAY',
      startMinute: 540,
      endMinute: 780,
      slotMinutes: 30,
      slotCount: 8,
    });
  });

  it('rejects an overlapping Monday window with scheduling.window_overlap', async () => {
    const doctorToken = tokens.get('DOCTOR') ?? '';
    const response = await request(app.getHttpServer())
      .post('/api/v1/doctors/me/schedule')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        clinicId,
        weekday: 'MONDAY',
        startMinute: 720,
        endMinute: 900,
        slotMinutes: 30,
      })
      .expect(409);

    expect(response.body.error).toBe('CONFLICT');
    expect(response.body.message).toBe('This working window overlaps an existing one.');

    const schedule = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/schedule`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);

    expect(schedule.body.windows).toHaveLength(1);
    expect(schedule.body.windows[0]).toMatchObject({
      startMinute: 540,
      endMinute: 780,
      slotCount: 8,
    });
  });

  it('creates clear time off; rejects time off that covers a SCHEDULED appointment', async () => {
    const doctorToken = tokens.get('DOCTOR') ?? '';

    const clearOff = await request(app.getHttpServer())
      .post('/api/v1/doctors/me/time-off')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        startsAt: '2026-09-01T00:00:00.000Z',
        endsAt: '2026-09-08T00:00:00.000Z',
        reason: 'Conference',
      })
      .expect(201);

    expect(clearOff.body).toMatchObject({
      doctorId,
      reason: 'Conference',
    });

    const appointmentStarts = new Date('2026-09-15T07:00:00.000Z');
    const appointmentEnds = new Date('2026-09-15T07:30:00.000Z');
    const appointment = await client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId,
        doctorId,
        clinicId,
        bookedById: patientId,
        startsAt: appointmentStarts,
        endsAt: appointmentEnds,
        status: 'SCHEDULED',
        updatedAt: new Date(),
      },
    });

    const conflict = await request(app.getHttpServer())
      .post('/api/v1/doctors/me/time-off')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        startsAt: '2026-09-14T00:00:00.000Z',
        endsAt: '2026-09-16T00:00:00.000Z',
        reason: 'Blocked leave',
      })
      .expect(409);

    expect(conflict.body.error).toBe('CONFLICT');
    expect(conflict.body.message).toBe(
      'Time off cannot be saved while appointments remain booked in this period.',
    );
    expect(conflict.body.details).toEqual({
      blockingAppointments: [
        {
          id: appointment.id,
          startsAt: appointmentStarts.toISOString(),
          patientId,
          clinicId,
        },
      ],
    });

    const stillScheduled = await client.appointment.findUnique({
      where: { id: appointment.id },
    });
    expect(stillScheduled?.status).toBe('SCHEDULED');
  });

  it('PATIENT create clinic answers 403 and writes no row', async () => {
    const before = await client.clinic.count();
    const patientToken = tokens.get('PATIENT') ?? '';

    const response = await request(app.getHttpServer())
      .post(CLINICS_URL)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        name: 'Unauthorized Clinic',
        addressLine: 'Nowhere',
        phone: '+201000000099',
        timezone: 'Africa/Cairo',
      })
      .expect(403);

    expect(response.body.error).toBe('FORBIDDEN');
    expect(await client.clinic.count()).toBe(before);
  });

  it('returns Arabic message for clinics.not_found under Accept-Language: ar', async () => {
    const adminToken = tokens.get('ADMIN') ?? '';
    const response = await request(app.getHttpServer())
      .get('/api/v1/clinics/00000000-0000-4000-8000-000000000099')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Accept-Language', 'ar')
      .expect(404);

    expect(response.body.error).toBe('NOT_FOUND');
    expect(response.body.message).toMatch(/[\u0600-\u06FF]/);
    expect(response.body.message).toBe('العيادة غير موجودة.');
  });

  it('returns Arabic message for scheduling.window_overlap under Accept-Language: ar', async () => {
    const doctorToken = tokens.get('DOCTOR') ?? '';
    const response = await request(app.getHttpServer())
      .post('/api/v1/doctors/me/schedule')
      .set('Authorization', `Bearer ${doctorToken}`)
      .set('Accept-Language', 'ar')
      .send({
        clinicId,
        weekday: 'MONDAY',
        startMinute: 720,
        endMinute: 900,
        slotMinutes: 30,
      })
      .expect(409);

    expect(response.body.error).toBe('CONFLICT');
    expect(response.body.message).toMatch(/[\u0600-\u06FF]/);
    expect(response.body.message).toBe('تتداخل نافذة العمل هذه مع نافذة موجودة.');
  });
});
