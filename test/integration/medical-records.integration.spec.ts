import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import {
  DEFAULT_TENANT_ID,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';
import {
  createMedicalRecord,
  initClinicalHarness,
  MEDICAL_RECORDS_URL,
  seedInProgressVisit,
  setAppointmentStatus,
  slotAt,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import { upcomingMonday } from './helpers/horizon-dates';

describe('medical records — US1 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'records');
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('creates a record on an IN_PROGRESS visit and returns absent vitals as null', async () => {
    const { appointmentId } = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });

    const response = await request(harness.app.getHttpServer())
      .post(MEDICAL_RECORDS_URL)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        appointmentId,
        chiefComplaint: 'Persistent dry cough',
        vitals: { pulseBpm: 72 },
      })
      .expect(201);

    expect(response.body).toMatchObject({
      appointmentId,
      patientId: harness.actors.patientA.id,
      chiefComplaint: 'Persistent dry cough',
    });
    expect(response.body.vitals.pulseBpm).toBe(72);
    expect(response.body.vitals.temperatureCelsius).toBeNull();
  });

  it('rejects recording against SCHEDULED, CANCELLED, and NO_SHOW visits', async () => {
    const scheduledId = await bookScheduled(harness.app, harness, 570);
    await expectRecordConflict(harness, scheduledId, 409, 'This visit has not started or cannot be recorded.');

    const cancelledId = await bookScheduled(harness.app, harness, 600);
    await setAppointmentStatus(
      harness.app,
      harness.actors.doctorA.token,
      cancelledId,
      'CANCELLED',
    );
    await expectRecordConflict(harness, cancelledId, 409, 'This visit has not started or cannot be recorded.');

    const noShowId = await bookScheduled(harness.app, harness, 630);
    await setAppointmentStatus(harness.app, harness.actors.doctorA.token, noShowId, 'IN_PROGRESS');
    await setAppointmentStatus(harness.app, harness.actors.doctorA.token, noShowId, 'COMPLETED');
    await harness.client.appointment.update({
      where: { id: noShowId },
      data: { status: 'NO_SHOW', endsAt: new Date(Date.now() - 60_000) },
    });
    await expectRecordConflict(harness, noShowId, 409, 'This visit has not started or cannot be recorded.');
  });

  it('rejects a second record for the same visit', async () => {
    const { appointmentId } = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 660,
    });
    await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId,
      chiefComplaint: 'First record',
    });

    const duplicate = await request(harness.app.getHttpServer())
      .post(MEDICAL_RECORDS_URL)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ appointmentId, chiefComplaint: 'Duplicate' });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe('A clinical record already exists for this visit.');
  });

  it('rejects missing chief complaint, out-of-range vitals, and unknown vitals properties', async () => {
    const { appointmentId } = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 690,
    });

    const missing = await request(harness.app.getHttpServer())
      .post(MEDICAL_RECORDS_URL)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ appointmentId });
    expect(missing.status).toBe(400);

    const outOfRange = await request(harness.app.getHttpServer())
      .post(MEDICAL_RECORDS_URL)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        appointmentId,
        chiefComplaint: 'Fever',
        vitals: { pulseBpm: 900 },
      });
    expect(outOfRange.status).toBe(400);

    const unknown = await request(harness.app.getHttpServer())
      .post(MEDICAL_RECORDS_URL)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        appointmentId,
        chiefComplaint: 'Fever',
        vitals: { bloodGlucose: 5.4 },
      });
    expect(unknown.status).toBe(400);
  });

  it('rejects a non-assigned doctor with 403', async () => {
    const { appointmentId } = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 720,
    });

    const response = await request(harness.app.getHttpServer())
      .post(MEDICAL_RECORDS_URL)
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({ appointmentId, chiefComplaint: 'Wrong doctor' })
      .expect(403);

    expect(response.body.error).toBe('FORBIDDEN');
  });
});

async function bookScheduled(
  app: INestApplication,
  harness: ClinicalHarness,
  minute: number,
): Promise<string> {
  const startsAt = slotAt(upcomingMonday(1), minute);
  const row = await harness.client.appointment.create({
    data: {
      tenantId: DEFAULT_TENANT_ID,
      patientId: harness.actors.patientA.id,
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60_000),
      status: 'SCHEDULED',
      bookedById: harness.actors.patientA.id,
    },
  });
  return row.id;
}

async function expectRecordConflict(
  harness: ClinicalHarness,
  appointmentId: string,
  status: number,
  message: string,
): Promise<void> {
  const response = await request(harness.app.getHttpServer())
    .post(MEDICAL_RECORDS_URL)
    .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
    .send({ appointmentId, chiefComplaint: 'Attempt' });
  expect(response.status).toBe(status);
  expect(response.body.message).toBe(message);
}
