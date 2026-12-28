import { INestApplication } from '@nestjs/common';
import { PrismaClient, type AppointmentStatus, type Role, type Weekday } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

import { localMinutesToInstant, localWeekday } from '../../src/common/time/clinic-time';
import { AdminAnalyticsService } from '../../src/modules/dashboards/admin-analytics.service';
import type { AdminAnalyticsQueryDto } from '../../src/modules/dashboards/dto/admin-analytics.query-dto';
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
const REVIEW_URL = '/api/v1/dashboards/admin/analytics';
const PASSWORD = 'admin-review-pass-1';
const FORBIDDEN = 'You do not have permission to perform this action';
const UNKNOWN_CLINIC = '00000000-0000-4000-8000-000000000000';

describe('admin clinic analytics (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let adminToken = '';
  let doctorToken = '';
  let receptionistToken = '';
  let patientToken = '';
  let doctorA = '';
  let doctorB = '';
  let doctorC = '';
  let patientId = '';
  let rateClinic = '';
  let emptyClinic = '';
  let utilClinic = '';
  let bareClinic = '';
  let overClinic = '';
  let meanClinic = '';
  let popClinic = '';
  let busyClinic = '';
  let quietClinic = '';
  let closedWithVisits = '';
  let closedEmpty = '';
  let refreshClinic = '';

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

  async function createClinic(name: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name,
        addressLine: '4 Review St',
        phone: '+201000000020',
        timezone: 'UTC',
      })
      .expect(201);
    return response.body.id as string;
  }

  async function addVisit(
    clinicId: string,
    doctorId: string,
    date: string,
    minute: number,
    status: AppointmentStatus,
    duration = 30,
  ): Promise<void> {
    const startsAt = localMinutesToInstant(date, minute, 'UTC');
    await client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId,
        doctorId,
        clinicId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + duration * 60 * 1000),
        status,
        bookedById: doctorId,
      },
    });
  }

  async function addWindow(
    clinicId: string,
    doctorId: string,
    date: string,
    startMinute: number,
    endMinute: number,
    slotMinutes: number,
  ): Promise<void> {
    await client.doctorWorkingWindow.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        doctorId,
        clinicId,
        weekday: localWeekday(date, 'UTC') as Weekday,
        startMinute,
        endMinute,
        slotMinutes,
      },
    });
  }

  function review(query: Record<string, string>, token = adminToken) {
    return request(app.getHttpServer())
      .get(REVIEW_URL)
      .query(query)
      .set('Authorization', `Bearer ${token}`);
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const admin = await provision('ADMIN', 'review-admin@example.com', 'Review Admin');
    adminToken = admin.token;
    const docA = await provision('DOCTOR', 'review-doctor-a@example.com', 'Hana Yusuf');
    doctorA = docA.id;
    doctorToken = docA.token;
    const docB = await provision('DOCTOR', 'review-doctor-b@example.com', 'Nora Adel');
    doctorB = docB.id;
    const docC = await provision('DOCTOR', 'review-doctor-c@example.com', 'Aaron Null');
    doctorC = docC.id;
    const patient = await provision('PATIENT', 'review-patient@example.com', 'Review Patient');
    patientId = patient.id;
    patientToken = patient.token;
    const receptionist = await provision('RECEPTIONIST', 'review-desk@example.com', 'Review Desk');
    receptionistToken = receptionist.token;

    rateClinic = await createClinic('Rate Clinic');
    emptyClinic = await createClinic('Empty Clinic');
    utilClinic = await createClinic('Util Clinic');
    bareClinic = await createClinic('Bare Clinic');
    overClinic = await createClinic('Over Clinic');
    meanClinic = await createClinic('Mean Clinic');
    popClinic = await createClinic('Pop Clinic');
    busyClinic = await createClinic('Bbb Busy');
    quietClinic = await createClinic('Aaa Quiet');
    closedWithVisits = await createClinic('Zzz Closed');
    closedEmpty = await createClinic('Mmm Silent');
    refreshClinic = await createClinic('Refresh Clinic');

    for (let index = 0; index < 8; index += 1) {
      await addVisit(rateClinic, doctorA, '2026-03-02', 480 + index * 30, 'COMPLETED');
    }
    await addVisit(rateClinic, doctorA, '2026-03-02', 720, 'CANCELLED');
    await addVisit(rateClinic, doctorA, '2026-03-02', 750, 'CANCELLED');
    await addVisit(rateClinic, doctorA, '2026-03-04', 480, 'CANCELLED');
    await addVisit(rateClinic, doctorA, '2026-03-04', 510, 'COMPLETED');
    await addVisit(rateClinic, doctorA, '2026-03-04', 540, 'COMPLETED');
    await addVisit(rateClinic, doctorA, '2026-03-05', 480, 'CANCELLED');
    await addVisit(rateClinic, doctorA, '2026-03-05', 510, 'CANCELLED');
    await addVisit(rateClinic, doctorA, '2026-03-05', 540, 'COMPLETED');

    await addWindow(utilClinic, doctorA, '2026-03-10', 540, 720, 30);
    await client.doctorTimeOff.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        doctorId: doctorA,
        startsAt: localMinutesToInstant('2026-03-10', 540, 'UTC'),
        endsAt: localMinutesToInstant('2026-03-10', 600, 'UTC'),
        reason: 'Morning block',
      },
    });
    await addVisit(utilClinic, doctorA, '2026-03-10', 600, 'COMPLETED');
    await addVisit(utilClinic, doctorA, '2026-03-10', 630, 'SCHEDULED');
    await addVisit(utilClinic, doctorA, '2026-03-10', 660, 'IN_PROGRESS');
    await addVisit(utilClinic, doctorA, '2026-03-10', 690, 'CANCELLED');
    await addVisit(utilClinic, doctorA, '2026-03-11', 600, 'NO_SHOW');
    await addVisit(bareClinic, doctorA, '2026-03-12', 600, 'COMPLETED');
    await addVisit(bareClinic, doctorA, '2026-03-13', 600, 'CANCELLED');

    await addWindow(overClinic, doctorA, '2026-03-16', 540, 570, 30);
    await addVisit(overClinic, doctorA, '2026-03-16', 540, 'COMPLETED');
    await addVisit(overClinic, doctorA, '2026-03-16', 600, 'COMPLETED');

    await addWindow(meanClinic, doctorA, '2026-03-17', 540, 640, 50);
    await addWindow(meanClinic, doctorB, '2026-03-17', 540, 590, 50);
    await addVisit(meanClinic, doctorA, '2026-03-17', 540, 'COMPLETED', 50);
    await addVisit(meanClinic, doctorB, '2026-03-17', 540, 'COMPLETED', 50);
    await addVisit(meanClinic, doctorC, '2026-03-17', 700, 'COMPLETED', 30);
    await client.user.update({ where: { id: doctorC }, data: { status: 'SUSPENDED' } });

    const popular: Array<[number, number, AppointmentStatus]> = [
      [420, 5, 'CANCELLED'],
      [480, 3, 'COMPLETED'],
      [540, 3, 'COMPLETED'],
    ];
    for (const [minute, count, status] of popular) {
      for (let index = 0; index < count; index += 1) {
        await addVisit(popClinic, doctorA, '2026-03-18', minute, status);
      }
    }
    for (const minute of [600, 630, 660, 690, 720, 750, 780, 810, 840]) {
      await addVisit(popClinic, doctorA, '2026-03-18', minute, 'COMPLETED');
    }

    await addVisit(busyClinic, doctorA, '2026-03-19', 600, 'COMPLETED');
    await addVisit(closedWithVisits, doctorA, '2026-03-19', 630, 'COMPLETED');
    await client.clinic.update({ where: { id: closedWithVisits }, data: { isActive: false } });
    await client.clinic.update({ where: { id: closedEmpty }, data: { isActive: false } });
    await addVisit(refreshClinic, doctorA, '2026-04-02', 600, 'COMPLETED');
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('pins cancellation rates, including zero visits', async () => {
    const twoOfTen = await review({
      startDate: '2026-03-02',
      endDate: '2026-03-02',
      clinicId: rateClinic,
    }).expect(200);
    expect(twoOfTen.body.overall.total).toBe(10);
    expect(twoOfTen.body.overall.cancellationRate).toBe(20);

    const none = await review({
      startDate: '2026-03-03',
      endDate: '2026-03-03',
      clinicId: emptyClinic,
    }).expect(200);
    expect(none.body.overall.total).toBe(0);
    expect(none.body.overall.cancellationRate).toBeNull();

    const oneOfThree = await review({
      startDate: '2026-03-04',
      endDate: '2026-03-04',
      clinicId: rateClinic,
    }).expect(200);
    expect(oneOfThree.body.overall.cancellationRate).toBe(33.3);

    const twoOfThree = await review({
      startDate: '2026-03-05',
      endDate: '2026-03-05',
      clinicId: rateClinic,
    }).expect(200);
    expect(twoOfThree.body.overall.cancellationRate).toBe(66.7);
  });

  it('pins utilization, no-shows, null utilization, and rates above 100', async () => {
    const util = await review({
      startDate: '2026-03-10',
      endDate: '2026-03-10',
      clinicId: utilClinic,
    }).expect(200);
    expect(util.body.overall.availableMinutes).toBe(120);
    expect(util.body.overall.bookedMinutes).toBe(90);
    expect(util.body.overall.utilization).toBe(75);

    const noShow = await review({
      startDate: '2026-03-11',
      endDate: '2026-03-11',
      clinicId: utilClinic,
    }).expect(200);
    expect(noShow.body.overall.bookedMinutes).toBe(30);

    const bare = await review({
      startDate: '2026-03-12',
      endDate: '2026-03-12',
      clinicId: bareClinic,
    }).expect(200);
    expect(bare.body.overall.bookedMinutes).toBe(30);
    expect(bare.body.overall.utilization).toBeNull();
    expect(bare.body.doctors[0].bookedMinutes).toBe(30);
    expect(bare.body.doctors[0].utilization).toBeNull();

    const cancelledOnly = await review({
      startDate: '2026-03-13',
      endDate: '2026-03-13',
      clinicId: bareClinic,
    }).expect(200);
    expect(cancelledOnly.body.overall.bookedMinutes).toBe(0);
    expect(cancelledOnly.body.overall.total).toBe(1);

    const over = await review({
      startDate: '2026-03-16',
      endDate: '2026-03-16',
      clinicId: overClinic,
    }).expect(200);
    expect(over.body.overall.bookedMinutes).toBeGreaterThan(over.body.overall.availableMinutes);
    expect(over.body.overall.utilization).toBeGreaterThan(100);
  });

  it('uses summed minutes for the practice rate and orders doctors with null last', async () => {
    const response = await review({
      startDate: '2026-03-17',
      endDate: '2026-03-17',
      clinicId: meanClinic,
    }).expect(200);
    expect(response.body.overall.utilization).toBe(86.7);
    expect(response.body.clinics[0].utilization).toBe(86.7);
    const doctors = response.body.doctors as Array<{
      doctorId: string;
      doctorName: string;
      utilization: number | null;
    }>;
    expect(doctors.map((row) => row.doctorId)).toEqual([doctorB, doctorA, doctorC]);
    expect(doctors[2]?.utilization).toBeNull();
    expect(doctors[2]?.doctorName).toBe('Aaron Null');
    const text = JSON.stringify(response.body);
    expect(text).not.toContain('patientId');
    expect(text).not.toContain('patientName');
    expect(text).not.toContain('chiefComplaint');
  });

  it('ranks non-cancelled local start times, at most 10', async () => {
    const response = await review({
      startDate: '2026-03-18',
      endDate: '2026-03-18',
      clinicId: popClinic,
    }).expect(200);
    const times = response.body.popularStartTimes as Array<{ time: string; count: number }>;
    expect(times.length).toBeLessThanOrEqual(10);
    expect(times[0]).toEqual({ time: '08:00', count: 3 });
    expect(times[1]).toEqual({ time: '09:00', count: 3 });
    expect(times.map((row) => row.time)).not.toContain('07:00');
    expect(times.map((row) => row.time)).not.toContain('14:00');
  });

  it('includes every active clinic and a deactivated clinic that had visits', async () => {
    const response = await review({ startDate: '2026-03-19', endDate: '2026-03-19' }).expect(200);
    const clinics = response.body.clinics as Array<{
      clinicId: string;
      clinicName: string;
      total: number;
      isActive: boolean;
    }>;
    const names = clinics.map((row) => row.clinicName);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    const quiet = clinics.find((row) => row.clinicId === quietClinic);
    const busy = clinics.find((row) => row.clinicId === busyClinic);
    const closed = clinics.find((row) => row.clinicId === closedWithVisits);
    expect(quiet).toMatchObject({ total: 0, isActive: true });
    expect(busy?.total).toBe(1);
    expect(closed).toMatchObject({ total: 1, isActive: false });
    expect(clinics.map((row) => row.clinicId)).not.toContain(closedEmpty);
    const quietIndex = clinics.findIndex((row) => row.clinicId === quietClinic);
    const busyIndex = clinics.findIndex((row) => row.clinicId === busyClinic);
    expect(quietIndex).toBeLessThan(busyIndex);

    const asked = await review({
      startDate: '2026-03-19',
      endDate: '2026-03-19',
      clinicId: closedEmpty,
    }).expect(200);
    expect(asked.body.clinics).toHaveLength(1);
    expect(asked.body.clinics[0].clinicId).toBe(closedEmpty);
    expect(asked.body.clinics[0].total).toBe(0);
    expect(asked.body.clinicId).toBe(closedEmpty);
  });

  it('rejects an unknown clinic, an inverted range, a long range, and an impossible date', async () => {
    const missing = await review({
      startDate: '2026-03-01',
      endDate: '2026-03-01',
      clinicId: UNKNOWN_CLINIC,
    }).expect(404);
    expect(missing.body.error).toBe('NOT_FOUND');
    expect(missing.body.message).toBe('Clinic not found.');

    const inverted = await review({ startDate: '2026-05-10', endDate: '2026-05-01' }).expect(400);
    expect(inverted.body.error).toBe('VALIDATION_ERROR');
    expect(inverted.body.message).toBe('The end date must be on or after the start date.');

    const tooLong = await review({ startDate: '2024-01-01', endDate: '2025-01-01' }).expect(400);
    expect(tooLong.body.error).toBe('VALIDATION_ERROR');
    expect(tooLong.body.message).toBe('The date range must be 366 days or fewer.');

    await review({ startDate: '2026-02-31', endDate: '2026-03-01' }).expect(400);
    await review({
      startDate: '2026-03-01',
      endDate: '2026-03-02',
      forceRefresh: 'maybe',
    }).expect(400);
  });

  it('refuses other roles without discarding the stored review', async () => {
    const first = await review({
      startDate: '2026-04-02',
      endDate: '2026-04-02',
      clinicId: refreshClinic,
    }).expect(200);
    for (const token of [doctorToken, receptionistToken, patientToken]) {
      const refused = await review(
        { startDate: '2026-04-02', endDate: '2026-04-02', clinicId: refreshClinic },
        token,
      ).expect(403);
      expect(refused.body.message).toBe(FORBIDDEN);
    }
    const again = await review({
      startDate: '2026-04-02',
      endDate: '2026-04-02',
      clinicId: refreshClinic,
    }).expect(200);
    expect(again.body.generatedAt).toBe(first.body.generatedAt);
  });

  it('keeps a copy for 5 minutes unless forceRefresh is true', async () => {
    const first = await review({
      startDate: '2026-04-02',
      endDate: '2026-04-02',
      clinicId: refreshClinic,
    }).expect(200);
    await addVisit(refreshClinic, doctorA, '2026-04-02', 660, 'COMPLETED');
    const cached = await review({
      startDate: '2026-04-02',
      endDate: '2026-04-02',
      clinicId: refreshClinic,
    }).expect(200);
    expect(cached.body.generatedAt).toBe(first.body.generatedAt);
    expect(cached.body.overall.total).toBe(first.body.overall.total);

    const fresh = await review({
      startDate: '2026-04-02',
      endDate: '2026-04-02',
      clinicId: refreshClinic,
      forceRefresh: 'true',
    }).expect(200);
    expect(fresh.body.generatedAt).not.toBe(first.body.generatedAt);
    expect(fresh.body.overall.total).toBe((first.body.overall.total as number) + 1);
  });

  it('returns a year-long forced review in under 3 seconds', async () => {
    const started = Date.now();
    await review({
      startDate: '2024-01-01',
      endDate: '2024-12-31',
      forceRefresh: 'true',
    }).expect(200);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('still calculates when Redis is unavailable', async () => {
    const analytics = app.get(AdminAnalyticsService);
    await appRef?.infra.redis.stop();
    const view = await analytics.getReview(
      {
        userId: doctorA,
        role: 'ADMIN',
        tenantId: DEFAULT_TENANT_ID,
        sessionId: '00000000-0000-4000-8000-000000000010',
        jti: '00000000-0000-4000-8000-000000000011',
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      {
        startDate: '2026-03-02',
        endDate: '2026-03-02',
        clinicId: rateClinic,
      } as AdminAnalyticsQueryDto,
      new Date(),
    );
    expect(view.overall.total).toBe(10);
    expect(view.overall.cancellationRate).toBe(20);
    expect(view.generatedAt).toBeInstanceOf(Date);
  });
});
