import { INestApplication } from '@nestjs/common';
import { PrismaClient, type AppointmentStatus, type Role } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

import { localCalendarDate, localMinutesToInstant } from '../../src/common/time/clinic-time';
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
const PASSWORD = 'doctor-day-pass-1';
const FORBIDDEN = 'You do not have permission to perform this action';
const COUNT_DATE = '2026-06-02';

describe('doctor day (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let adminToken = '';
  let doctorToken = '';
  let doctorBToken = '';
  let receptionistToken = '';
  let patientToken = '';
  let namingToken = '';
  let todayToken = '';
  let doctorBAppointmentId = '';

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

  async function createClinic(name: string, timezone: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name,
        addressLine: '1 Dashboard St',
        phone: '+201000000010',
        timezone,
      })
      .expect(201);
    return response.body.id as string;
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const admin = await provision('ADMIN', 'day-admin@example.com', 'Day Admin');
    adminToken = admin.token;
    const doctor = await provision('DOCTOR', 'day-doctor@example.com', 'Day Doctor');
    doctorToken = doctor.token;
    const doctorB = await provision('DOCTOR', 'day-doctor-b@example.com', 'Other Doctor');
    doctorBToken = doctorB.token;
    const naming = await provision('DOCTOR', 'day-naming@example.com', 'Naming Doctor');
    namingToken = naming.token;
    const today = await provision('DOCTOR', 'day-today@example.com', 'Today Doctor');
    todayToken = today.token;
    const receptionist = await provision(
      'RECEPTIONIST',
      'day-receptionist@example.com',
      'Day Desk',
    );
    receptionistToken = receptionist.token;

    const patients: Array<{ id: string; token: string }> = [];
    for (let index = 1; index <= 10; index += 1) {
      patients.push(
        await provision('PATIENT', `day-patient-${index}@example.com`, `Patient ${index}`),
      );
    }
    const firstPatient = patients[0];
    if (!firstPatient) {
      throw new Error('patients were not provisioned');
    }
    patientToken = firstPatient.token;

    const clinicId = await createClinic('Day Count Clinic', 'UTC');
    const at = (hour: number, minute: number): Date =>
      new Date(Date.UTC(2026, 5, 2, hour, minute, 0));
    const rows: Array<[number, AppointmentStatus, number, number]> = [
      [0, 'COMPLETED', 8, 0],
      [1, 'COMPLETED', 8, 30],
      [2, 'COMPLETED', 9, 0],
      [3, 'COMPLETED', 9, 30],
      [4, 'COMPLETED', 10, 0],
      [5, 'IN_PROGRESS', 10, 30],
      [6, 'SCHEDULED', 11, 0],
      [7, 'SCHEDULED', 11, 30],
      [8, 'SCHEDULED', 12, 0],
      [0, 'SCHEDULED', 12, 30],
      [9, 'CANCELLED', 13, 0],
      [1, 'NO_SHOW', 13, 30],
    ];
    for (const [patientIndex, status, hour, minute] of rows) {
      const patient = patients[patientIndex];
      if (!patient) {
        throw new Error(`missing patient ${patientIndex}`);
      }
      const startsAt = at(hour, minute);
      await client.appointment.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          patientId: patient.id,
          doctorId: doctor.id,
          clinicId,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 30 * 60 * 1000),
          status,
          bookedById: doctor.id,
        },
      });
    }

    const other = await client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId: firstPatient.id,
        doctorId: doctorB.id,
        clinicId,
        startsAt: at(15, 0),
        endsAt: at(15, 30),
        status: 'SCHEDULED',
        bookedById: doctorB.id,
      },
    });
    doctorBAppointmentId = other.id;

    const alpha = await createClinic('Alpha Naming', 'UTC');
    const beta = await createClinic('Beta Naming', 'UTC');
    const cedar = await createClinic('Cedar Naming', 'UTC');
    const delta = await createClinic('Delta Naming', 'UTC');
    await client.doctorWorkingWindow.createMany({
      data: [
        {
          tenantId: DEFAULT_TENANT_ID,
          doctorId: naming.id,
          clinicId: alpha,
          weekday: 'TUESDAY',
          startMinute: 540,
          endMinute: 720,
          slotMinutes: 30,
        },
        {
          tenantId: DEFAULT_TENANT_ID,
          doctorId: naming.id,
          clinicId: delta,
          weekday: 'TUESDAY',
          startMinute: 540,
          endMinute: 720,
          slotMinutes: 30,
        },
      ],
    });
    await client.clinic.update({ where: { id: delta }, data: { isActive: false } });
    const betaStart = new Date(Date.UTC(2026, 5, 2, 10, 0, 0));
    await client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId: firstPatient.id,
        doctorId: naming.id,
        clinicId: beta,
        startsAt: betaStart,
        endsAt: new Date(betaStart.getTime() + 30 * 60 * 1000),
        status: 'SCHEDULED',
        bookedById: naming.id,
      },
    });
    void cedar;

    const cairo = await createClinic('Today Cairo', 'Africa/Cairo');
    const todayDate = localCalendarDate(new Date(), 'Africa/Cairo');
    const todayStart = localMinutesToInstant(todayDate, 600, 'Africa/Cairo');
    await client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId: firstPatient.id,
        doctorId: today.id,
        clinicId: cairo,
        startsAt: todayStart,
        endsAt: new Date(todayStart.getTime() + 30 * 60 * 1000),
        status: 'SCHEDULED',
        bookedById: today.id,
      },
    });
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('returns the seeded day under 3 seconds, without clinical fields', async () => {
    const started = Date.now();
    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: COUNT_DATE })
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect(Date.now() - started).toBeLessThan(3_000);

    const summary = response.body.summary as {
      total: number;
      remaining: number;
      inProgress: number;
      completed: number;
      cancelled: number;
      noShow: number;
      distinctPatients: number;
      distinctPatientsSeen: number;
    };
    expect(summary).toEqual({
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
      summary.remaining +
        summary.inProgress +
        summary.completed +
        summary.cancelled +
        summary.noShow,
    ).toBe(summary.total);

    expect(response.body.currentAppointment.status).toBe('IN_PROGRESS');
    const upcoming = response.body.upcomingAppointments as Array<{
      startsAt: string;
      awaitingStart: boolean;
      status: string;
    }>;
    expect(upcoming).toHaveLength(4);
    const starts = upcoming.map((row) => row.startsAt);
    expect([...starts].sort()).toEqual(starts);
    expect(upcoming.every((row) => row.awaitingStart && row.status === 'SCHEDULED')).toBe(true);

    const listed = JSON.stringify({
      current: response.body.currentAppointment,
      additional: response.body.additionalOpenAppointments,
      upcoming: response.body.upcomingAppointments,
    });
    expect(listed).not.toContain('COMPLETED');
    expect(listed).not.toContain('CANCELLED');
    expect(listed).not.toContain('NO_SHOW');

    const text = JSON.stringify(response.body);
    expect(text).not.toContain('chiefComplaint');
    expect(text).not.toContain('diagnosis');
    expect(text).not.toContain('clinicalNotes');
    expect(text).not.toContain('vitals');
    expect(response.body.upcomingAppointments).toEqual(expect.any(Array));
    expect(response.body.missingRecords).toEqual(expect.any(Array));
    expect(response.body.stillOpenRecords).toEqual(expect.any(Array));
  });

  it('refuses a receptionist, a patient, and an administrator', async () => {
    for (const token of [receptionistToken, patientToken, adminToken]) {
      const response = await request(app.getHttpServer())
        .get(DAY_URL)
        .query({ date: COUNT_DATE })
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(response.body.message).toBe(FORBIDDEN);
    }
  });

  it('shows a second doctor only their own visit', async () => {
    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: COUNT_DATE })
      .set('Authorization', `Bearer ${doctorBToken}`)
      .expect(200);
    expect(response.body.summary.total).toBe(1);
    expect(response.body.upcomingAppointments[0].appointmentId).toBe(doctorBAppointmentId);

    const owner = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: COUNT_DATE })
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    const text = JSON.stringify(owner.body);
    expect(text).not.toContain(doctorBAppointmentId);
  });

  it('rejects a doctorId query parameter', async () => {
    await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: COUNT_DATE, doctorId: '00000000-0000-4000-8000-000000000000' })
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(400);
  });

  it('names clinics with a Tuesday window or a Tuesday visit, including a deactivated clinic', async () => {
    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: COUNT_DATE })
      .set('Authorization', `Bearer ${namingToken}`)
      .expect(200);
    const names = (response.body.clinics as Array<{ clinicName: string }>).map(
      (row) => row.clinicName,
    );
    expect(names).toEqual(['Alpha Naming', 'Beta Naming', 'Delta Naming']);
  });

  it('returns zeros and empty lists for a date with no window and no visit', async () => {
    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .query({ date: '2026-06-03' })
      .set('Authorization', `Bearer ${namingToken}`)
      .expect(200);
    expect(response.body.summary.total).toBe(0);
    expect(response.body.currentAppointment).toBeNull();
    expect(response.body.upcomingAppointments).toEqual([]);
    expect(response.body.additionalOpenAppointments).toEqual([]);
    expect(response.body.clinics).toEqual([]);
  });

  it('uses each clinic local date when the query omits date', async () => {
    const response = await request(app.getHttpServer())
      .get(DAY_URL)
      .set('Authorization', `Bearer ${todayToken}`)
      .expect(200);
    expect(response.body.summary.total).toBe(1);
    expect(response.body.clinics[0].date).toBe(localCalendarDate(new Date(), 'Africa/Cairo'));
    expect(response.body.clinics[0].timezone).toBe('Africa/Cairo');
  });
});
