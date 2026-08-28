import request from 'supertest';

import {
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
  type ClinicalHarness,
} from './helpers/clinical-fixture';

describe('prescription cancellation — US3 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let prescriptionId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'rx-cancel');

    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Cancellation test',
    });

    const issued = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${record.id}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        items: [{ medicationName: 'Drug', dosage: '10mg', frequency: 'OD', durationDays: 7 }],
      })
      .expect(201);
    prescriptionId = issued.body.id as string;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('cancels with reason and remains fully readable with all items', async () => {
    const cancelled = await request(harness.app.getHttpServer())
      .patch(`/api/v1/prescriptions/${prescriptionId}/cancel`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ reason: 'Patient allergic reaction' })
      .expect(200);

    expect(cancelled.body.status).toBe('CANCELLED');
    expect(cancelled.body.cancellationReason).toBe('Patient allergic reaction');
    expect(cancelled.body.items).toHaveLength(1);

    const readBack = await request(harness.app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);
    expect(readBack.body.items).toHaveLength(1);
    expect(readBack.body.status).toBe('CANCELLED');
  });

  it('rejects missing reason, double cancel, and non-issuing doctor', async () => {
    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientB,
      minute: 600,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Second rx',
    });
    const rx = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${record.id}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        items: [{ medicationName: 'Drug B', dosage: '5mg', frequency: 'BID', durationDays: 3 }],
      })
      .expect(201);
    const id = rx.body.id as string;

    const noReason = await request(harness.app.getHttpServer())
      .patch(`/api/v1/prescriptions/${id}/cancel`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({});
    expect(noReason.status).toBe(400);

    await request(harness.app.getHttpServer())
      .patch(`/api/v1/prescriptions/${id}/cancel`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ reason: 'First cancel' })
      .expect(200);

    const again = await request(harness.app.getHttpServer())
      .patch(`/api/v1/prescriptions/${id}/cancel`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ reason: 'Second cancel' });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe('This prescription has already been cancelled.');

    const visitC = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorB,
      patient: harness.actors.patientA,
      minute: 630,
    });
    const recordC = await createMedicalRecord(harness.app, harness.actors.doctorB.token, {
      appointmentId: visitC.appointmentId,
      chiefComplaint: 'Doctor B rx',
    });
    const rxC = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordC.id}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({
        items: [{ medicationName: 'Drug C', dosage: '1mg', frequency: 'OD', durationDays: 1 }],
      })
      .expect(201);

    const refused = await request(harness.app.getHttpServer())
      .patch(`/api/v1/prescriptions/${rxC.body.id}/cancel`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ reason: 'Not my prescription' });
    expect(refused.status).toBe(403);
  });
});
