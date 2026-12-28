import { INestApplication } from '@nestjs/common';
import { PrismaClient, type Role } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

import { localMinutesToInstant } from '../../../src/common/time/clinic-time';
import { UsersService } from '../../../src/modules/users/users.service';
import {
  DEFAULT_TENANT_ID,
  DEFAULT_TENANT_SLUG,
  type AppTestContext,
} from '../../setup/nest-app';
import { upcomingMonday } from './horizon-dates';

export const CLINICAL_PASSWORD = 'clinical-pass-1';
export const TIMEZONE = 'Africa/Cairo';
export const BOOK_DATE = upcomingMonday(0);
export const LOGIN_URL = '/api/v1/auth/login';
export const APPOINTMENTS_URL = '/api/v1/appointments';
export const MEDICAL_RECORDS_URL = '/api/v1/medical-records';

let nextSlotMinute = 540;

/** Returns the next half-hour slot on alternating Mondays to avoid booking conflicts. */
export function nextVisitSlot(): { date: string; startsAt: Date } {
  const date = nextSlotMinute >= 960 ? upcomingMonday(1) : upcomingMonday(0);
  const minute = nextSlotMinute >= 960 ? nextSlotMinute - 420 : nextSlotMinute;
  nextSlotMinute += 30;
  if (nextSlotMinute > 990) {
    nextSlotMinute = 540;
  }
  return { date, startsAt: slotAt(date, minute) };
}

export interface Actor {
  readonly id: string;
  readonly token: string;
}

export interface ClinicalActors {
  readonly admin: Actor;
  readonly doctorA: Actor;
  readonly doctorB: Actor;
  readonly patientA: Actor;
  readonly patientB: Actor;
  readonly receptionist: Actor;
  readonly clinicId: string;
}

export interface ClinicalHarness {
  readonly app: INestApplication;
  readonly client: PrismaClient;
  readonly actors: ClinicalActors;
  readonly tokens: Map<string, string>;
}

export async function provisionUser(
  app: INestApplication,
  tokens: Map<string, string>,
  role: Role,
  email: string,
): Promise<Actor> {
  const users = app.get(UsersService);
  const profile =
    role === 'PATIENT'
      ? { fullName: email, phone: '+201234567890' }
      : role === 'DOCTOR'
        ? { fullName: email, specialty: 'General Practice' }
        : { fullName: email };
  const provisioned = await users.provisionAccount({
    tenantId: role === 'SUPER_ADMIN' ? null : DEFAULT_TENANT_ID,
    email,
    password: CLINICAL_PASSWORD,
    role,
    profile,
  });
  const response = await request(app.getHttpServer())
    .post(LOGIN_URL)
    .send({
      email,
      password: CLINICAL_PASSWORD,
      ...(role === 'SUPER_ADMIN' ? {} : { tenantSlug: DEFAULT_TENANT_SLUG }),
    })
    .expect(200);
  const token = response.body.tokens.accessToken as string;
  tokens.set(email, token);
  return { id: provisioned.id, token };
}

export async function initClinicalHarness(
  appRef: AppTestContext,
  prefix = 'clinical',
): Promise<ClinicalHarness> {
  const app = appRef.app;
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
  });
  const tokens = new Map<string, string>();

  const admin = await provisionUser(app, tokens, 'ADMIN', `${prefix}-admin@example.com`);
  const doctorA = await provisionUser(app, tokens, 'DOCTOR', `${prefix}-doctor-a@example.com`);
  const doctorB = await provisionUser(app, tokens, 'DOCTOR', `${prefix}-doctor-b@example.com`);
  const patientA = await provisionUser(app, tokens, 'PATIENT', `${prefix}-patient-a@example.com`);
  const patientB = await provisionUser(app, tokens, 'PATIENT', `${prefix}-patient-b@example.com`);
  const receptionist = await provisionUser(
    app,
    tokens,
    'RECEPTIONIST',
    `${prefix}-receptionist@example.com`,
  );

  const clinic = await request(app.getHttpServer())
    .post('/api/v1/clinics')
    .set('Authorization', `Bearer ${admin.token}`)
    .send({
      name: `${prefix} Clinic`,
      addressLine: '1 Nile St',
      phone: '+201000000099',
      timezone: TIMEZONE,
    })
    .expect(201);
  const clinicId = clinic.body.id as string;

  await request(app.getHttpServer())
    .put(`/api/v1/receptionists/${receptionist.id}/clinics`)
    .set('Authorization', `Bearer ${admin.token}`)
    .send({ clinicIds: [clinicId] })
    .expect(200);

  for (const doc of [doctorA, doctorB]) {
    await request(app.getHttpServer())
      .post(`/api/v1/doctors/${doc.id}/schedule`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        clinicId,
        weekday: 'MONDAY',
        startMinute: 540,
        endMinute: 1020,
        slotMinutes: 30,
      })
      .expect(201);
  }

  return {
    app,
    client,
    tokens,
    actors: { admin, doctorA, doctorB, patientA, patientB, receptionist, clinicId },
  };
}

export async function bookAppointment(
  app: INestApplication,
  token: string,
  opts: {
    doctorId: string;
    clinicId: string;
    startsAt: Date;
    patientId?: string;
  },
): Promise<string> {
  const body: Record<string, string> = {
    doctorId: opts.doctorId,
    clinicId: opts.clinicId,
    startsAt: opts.startsAt.toISOString(),
  };
  if (opts.patientId !== undefined) {
    body.patientId = opts.patientId;
  }
  const response = await request(app.getHttpServer())
    .post(APPOINTMENTS_URL)
    .set('Authorization', `Bearer ${token}`)
    .send(body)
    .expect(201);
  return response.body.id as string;
}

export async function setAppointmentStatus(
  app: INestApplication,
  doctorToken: string,
  appointmentId: string,
  status: 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW',
  extra?: { reason?: string },
): Promise<void> {
  if (status === 'CANCELLED') {
    await request(app.getHttpServer())
      .patch(`${APPOINTMENTS_URL}/${appointmentId}/cancel`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ reason: extra?.reason ?? 'Cancelled for test' })
      .expect(200);
    return;
  }
  await request(app.getHttpServer())
    .patch(`${APPOINTMENTS_URL}/${appointmentId}/status`)
    .set('Authorization', `Bearer ${doctorToken}`)
    .send({ status })
    .expect(200);
}

export async function createMedicalRecord(
  app: INestApplication,
  doctorToken: string,
  body: Record<string, unknown>,
): Promise<{ id: string; [key: string]: unknown }> {
  const response = await request(app.getHttpServer())
    .post(MEDICAL_RECORDS_URL)
    .set('Authorization', `Bearer ${doctorToken}`)
    .send(body)
    .expect(201);
  return response.body as { id: string; [key: string]: unknown };
}

export function slotAt(date: string, minute: number): Date {
  return localMinutesToInstant(date, minute, TIMEZONE);
}

export async function seedInProgressVisit(
  harness: ClinicalHarness,
  opts?: {
    doctor?: Actor;
    patient?: Actor;
    date?: string;
    minute?: number;
  },
): Promise<{ appointmentId: string; startsAt: Date }> {
  const doctor = opts?.doctor ?? harness.actors.doctorA;
  const patient = opts?.patient ?? harness.actors.patientA;
  const startsAt =
    opts?.date !== undefined && opts?.minute !== undefined
      ? slotAt(opts.date, opts.minute)
      : nextVisitSlot().startsAt;
  const appointmentId = await bookAppointment(harness.app, patient.token, {
    doctorId: doctor.id,
    clinicId: harness.actors.clinicId,
    startsAt,
  });
  await setAppointmentStatus(harness.app, doctor.token, appointmentId, 'IN_PROGRESS');
  return { appointmentId, startsAt };
}
