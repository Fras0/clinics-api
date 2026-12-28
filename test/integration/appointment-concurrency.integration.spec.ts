import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Role } from '@prisma/client';
import request from 'supertest';

import { localMinutesToInstant } from '../../src/common/time/clinic-time';
import { upcomingMonday } from './helpers/horizon-dates';
import { AppointmentsService } from '../../src/modules/appointments/appointments.service';
import { BookingUnavailableError } from '../../src/modules/appointments/errors';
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
const PASSWORD = 'concurrency-pass-1';
const TIMEZONE = 'Africa/Cairo';
const BOOK_DATE = upcomingMonday(0);
/** SC-001 coverage: 20 trials × 10 racers — enough to catch races without multi-minute CI. */
const CONCURRENCY_TRIALS = 20;
const RACING_PATIENTS = 10;

/**
 * Quickstart Scenario 3 — booking under concurrency (US3).
 */
describe('appointment concurrency — US3 (integration)', () => {
  jest.setTimeout(600_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let adminToken = '';
  let doctorId = '';
  let clinicId = '';
  const patientTokens: string[] = [];
  const patientIds: string[] = [];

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

    const admin = await provision('ADMIN', 'conc-admin@example.com');
    adminToken = admin.token;
    const doctor = await provision('DOCTOR', 'conc-doctor@example.com');
    doctorId = doctor.id;

    for (let i = 0; i < RACING_PATIENTS; i++) {
      const patient = await provision('PATIENT', `conc-patient-${i}@example.com`);
      patientIds.push(patient.id);
      patientTokens.push(patient.token);
    }

    const clinic = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Concurrency Clinic',
        addressLine: '2 Nile St',
        phone: '+201000000020',
        timezone: TIMEZONE,
      })
      .expect(201);
    clinicId = clinic.body.id as string;

    // Monday 09:00–17:00 — concurrency trials reuse one slot by cancelling winners.
    await request(app.getHttpServer())
      .post(`/api/v1/doctors/${doctorId}/schedule`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        clinicId,
        weekday: 'MONDAY',
        startMinute: 540,
        endMinute: 1020,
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

  it('books a free slot and removes it from availability', async () => {
    const startsAt = localMinutesToInstant(BOOK_DATE, 540, TIMEZONE);
    const before = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: BOOK_DATE, clinicId })
      .set('Authorization', `Bearer ${patientTokens[0]}`)
      .expect(200);

    expect(
      before.body.slots.some((s: { startsAt: string }) => s.startsAt === startsAt.toISOString()),
    ).toBe(true);

    await request(app.getHttpServer())
      .post(APPOINTMENTS_URL)
      .set('Authorization', `Bearer ${patientTokens[0]}`)
      .send({
        doctorId,
        clinicId,
        startsAt: startsAt.toISOString(),
      })
      .expect(201);

    const after = await request(app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}/available-slots`)
      .query({ date: BOOK_DATE, clinicId })
      .set('Authorization', `Bearer ${patientTokens[0]}`)
      .expect(200);

    expect(
      after.body.slots.some((s: { startsAt: string }) => s.startsAt === startsAt.toISOString()),
    ).toBe(false);
  });

  it('admits exactly one of ten concurrent bookings across repeated trials', async () => {
    // Dedicated slot (09:30) — free-slot test used 09:00.
    const startsAt = localMinutesToInstant(BOOK_DATE, 570, TIMEZONE);

    for (let trial = 0; trial < CONCURRENCY_TRIALS; trial++) {
      const responses = await Promise.all(
        patientTokens.map((token) =>
          request(app.getHttpServer())
            .post(APPOINTMENTS_URL)
            .set('Authorization', `Bearer ${token}`)
            .send({
              doctorId,
              clinicId,
              startsAt: startsAt.toISOString(),
            }),
        ),
      );

      const created = responses.filter((r) => r.status === 201);
      const conflicts = responses.filter((r) => r.status === 409);
      const other = responses
        .filter((r) => r.status !== 201 && r.status !== 409)
        .map((r) => ({ status: r.status, body: r.body }));
      expect({
        trial,
        created: created.length,
        conflicts: conflicts.length,
        other,
      }).toEqual({
        trial,
        created: 1,
        conflicts: 9,
        other: [],
      });

      for (const conflict of conflicts) {
        expect(conflict.body.error).toBe('CONFLICT');
        expect(conflict.body.message).toBe('This time slot has already been booked.');
      }

      const rows = await client.appointment.findMany({
        where: { doctorId, startsAt, status: { in: ['SCHEDULED', 'IN_PROGRESS'] } },
      });
      expect(rows).toHaveLength(1);

      const events = await client.appointmentEvent.findMany({
        where: { appointmentId: rows[0]!.id },
      });
      expect(events).toHaveLength(1);
      expect(events[0]!.type).toBe('BOOKED');

      // Losers must leave no BOOKED event on any other *active* row (FR-013).
      // Cancelled winners from prior trials still retain their history by design.
      const orphanEvents = await client.appointmentEvent.count({
        where: {
          type: 'BOOKED',
          appointment: {
            doctorId,
            startsAt,
            status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
            NOT: { id: rows[0]!.id },
          },
        },
      });
      expect(orphanEvents).toBe(0);

      // Free the doctor-instant for the next trial (cascade keeps history on this row).
      await client.appointment.update({
        where: { id: rows[0]!.id },
        data: { status: 'CANCELLED', cancellationReason: 'concurrency-trial-reset' },
      });
    }
  });

  it('fails closed with BookingUnavailableError and no row when the lock store is unreachable', async () => {
    const startsAt = localMinutesToInstant(BOOK_DATE, 600, TIMEZONE);
    const appointments = app.get(AppointmentsService);
    const auth = {
      userId: patientIds[1]!,
      role: 'PATIENT' as const,
      tenantId: DEFAULT_TENANT_ID,
      sessionId: '00000000-0000-4000-8000-000000000001',
      jti: '00000000-0000-4000-8000-000000000002',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };

    // Prefer stop over pause: paused Redis still looks "ready" to ioredis (SET hangs),
    // and a killed test leaves containers paused forever, stranding later suites.
    // HTTP auth also needs Redis (revocation), so exercise fail-closed on the service.
    await appRef!.infra.redis.stop();

    await expect(appointments.book({ doctorId, clinicId, startsAt }, auth)).rejects.toBeInstanceOf(
      BookingUnavailableError,
    );

    const rows = await client.appointment.count({
      where: { doctorId, startsAt },
    });
    expect(rows).toBe(0);
  });

  it('leaves exactly one row when two concurrent inserts race the partial unique index', async () => {
    const startsAt = localMinutesToInstant(BOOK_DATE, 630, TIMEZONE);
    const endsAt = localMinutesToInstant(BOOK_DATE, 660, TIMEZONE);

    const results = await Promise.allSettled([
      client.appointment.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          patientId: patientIds[0]!,
          doctorId,
          clinicId,
          startsAt,
          endsAt,
          status: 'SCHEDULED',
          bookedById: patientIds[0]!,
        },
      }),
      client.appointment.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          patientId: patientIds[1]!,
          doctorId,
          clinicId,
          startsAt,
          endsAt,
          status: 'SCHEDULED',
          bookedById: patientIds[1]!,
        },
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const rows = await client.appointment.findMany({
      where: { doctorId, startsAt, status: { in: ['SCHEDULED', 'IN_PROGRESS'] } },
    });
    expect(rows).toHaveLength(1);
  });
});
