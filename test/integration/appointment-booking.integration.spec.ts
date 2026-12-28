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
const PASSWORD = 'booking-rules-pass-1';
const TIMEZONE = 'Africa/Cairo';
/** Monday inside the default 90-day booking horizon. */
const BOOK_DATE = upcomingMonday(0);

/**
 * Quickstart Scenario 4 — booking rules (US3).
 */
describe('appointment booking rules — US3 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  const tokens = new Map<string, string>();
  let doctorId = '';
  let doctorBId = '';
  let patientId = '';
  let patientBId = '';
  let receptionistId = '';
  let clinicId = '';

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

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const admin = await provision('ADMIN', 'book-admin@example.com');
    const doctor = await provision('DOCTOR', 'book-doctor@example.com');
    doctorId = doctor.id;
    const doctorB = await provision('DOCTOR', 'book-doctor-b@example.com');
    doctorBId = doctorB.id;
    const patient = await provision('PATIENT', 'book-patient@example.com');
    patientId = patient.id;
    const patientB = await provision('PATIENT', 'book-patient-b@example.com');
    patientBId = patientB.id;
    const receptionist = await provision('RECEPTIONIST', 'book-receptionist@example.com');
    receptionistId = receptionist.id;

    const clinic = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        name: 'Booking Rules Clinic',
        addressLine: '1 Nile St',
        phone: '+201000000010',
        timezone: TIMEZONE,
      })
      .expect(201);
    clinicId = clinic.body.id as string;

    await request(app.getHttpServer())
      .put(`/api/v1/receptionists/${receptionistId}/clinics`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ clinicIds: [clinicId] })
      .expect(200);

    for (const docId of [doctorId, doctorBId]) {
      await request(app.getHttpServer())
        .post(`/api/v1/doctors/${docId}/schedule`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({
          clinicId,
          weekday: 'MONDAY',
          startMinute: 540,
          endMinute: 720,
          slotMinutes: 30,
        })
        .expect(201);
    }

    // Time off covering 11:00–11:30 Cairo (08:00–08:30Z) on the book date.
    await request(app.getHttpServer())
      .post(`/api/v1/doctors/${doctorId}/time-off`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        startsAt: localMinutesToInstant(BOOK_DATE, 660, TIMEZONE).toISOString(),
        endsAt: localMinutesToInstant(BOOK_DATE, 690, TIMEZONE).toISOString(),
        reason: 'Break',
      })
      .expect(201);
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('RECEPTIONIST books on behalf of an identified patient', async () => {
    const startsAt = localMinutesToInstant(BOOK_DATE, 540, TIMEZONE);
    const response = await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${tokens.get('book-receptionist@example.com')}`)
      .send({
        doctorId,
        clinicId,
        startsAt: startsAt.toISOString(),
        patientId,
      })
      .expect(201);

    expect(response.body).toMatchObject({
      patientId,
      doctorId,
      clinicId,
      status: 'SCHEDULED',
      timezone: TIMEZONE,
    });
    expect(response.body.localStart).toBe(`${BOOK_DATE} 09:00`);
  });

  it('PATIENT booking for someone else gets 403', async () => {
    const startsAt = localMinutesToInstant(BOOK_DATE, 570, TIMEZONE);
    const response = await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${tokens.get('book-patient@example.com')}`)
      .send({
        doctorId,
        clinicId,
        startsAt: startsAt.toISOString(),
        patientId: patientBId,
      })
      .expect(403);

    expect(response.body.error).toBe('FORBIDDEN');
    expect(response.body.message).toBe('You do not have permission to perform this action');
  });

  it('rejects unaligned, out-of-hours, in-time-off, and past starts with slot_not_bookable', async () => {
    const token = tokens.get('book-patient-b@example.com') ?? '';

    const cases: { label: string; startsAt: Date }[] = [
      {
        label: 'unaligned',
        startsAt: localMinutesToInstant(BOOK_DATE, 555, TIMEZONE),
      },
      {
        label: 'out-of-hours',
        startsAt: localMinutesToInstant(BOOK_DATE, 480, TIMEZONE),
      },
      {
        label: 'in-time-off',
        startsAt: localMinutesToInstant(BOOK_DATE, 660, TIMEZONE),
      },
      {
        label: 'past',
        startsAt: localMinutesToInstant('2026-08-03', 540, TIMEZONE),
      },
    ];

    for (const c of cases) {
      const response = await request(app.getHttpServer())
        .post(APPOINTMENTS_URL)
        .set('Authorization', `Bearer ${token}`)
        .send({
          doctorId,
          clinicId,
          startsAt: c.startsAt.toISOString(),
        });
      expect({ label: c.label, status: response.status, body: response.body }).toEqual({
        label: c.label,
        status: 400,
        body: expect.objectContaining({
          error: 'VALIDATION_ERROR',
          message: 'This time is not available for booking.',
        }),
      });
    }
  });

  it('rejects a second overlapping appointment for the same patient', async () => {
    const token = tokens.get('book-patient-b@example.com') ?? '';
    const firstStart = localMinutesToInstant(BOOK_DATE, 600, TIMEZONE);
    await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${token}`)
      .send({
        doctorId,
        clinicId,
        startsAt: firstStart.toISOString(),
      })
      .expect(201);

    // Same wall-clock on a different doctor — patient range overlaps.
    const overlapStart = localMinutesToInstant(BOOK_DATE, 600, TIMEZONE);
    const response = await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${token}`)
      .send({
        doctorId: doctorBId,
        clinicId,
        startsAt: overlapStart.toISOString(),
      })
      .expect(409);

    expect(response.body.error).toBe('CONFLICT');
    expect(response.body.message).toBe('You already have an appointment at this time.');
  });

  it('returns Arabic message for appointments.slot_already_booked under Accept-Language: ar', async () => {
    const tokenA = tokens.get('book-patient@example.com') ?? '';
    const tokenB = tokens.get('book-patient-b@example.com') ?? '';
    // 10:30 local — free after earlier tests used 09:00 and 10:00.
    const startsAt = localMinutesToInstant(BOOK_DATE, 630, TIMEZONE);

    await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ doctorId, clinicId, startsAt: startsAt.toISOString() })
      .expect(201);

    const response = await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('Accept-Language', 'ar')
      .send({ doctorId, clinicId, startsAt: startsAt.toISOString() })
      .expect(409);

    expect(response.body.error).toBe('CONFLICT');
    expect(response.body.message).toMatch(/[\u0600-\u06FF]/);
    expect(response.body.message).toBe('تم حجز هذه الفترة الزمنية بالفعل.');
  });
});
