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

describe('prescriptions — US3 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let recordId = '';
  let prescriptionId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'rx');

    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Prescription visit',
    });
    recordId = record.id;

    const issued = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        items: [
          { medicationName: 'Amoxicillin', dosage: '500mg', frequency: 'TID', durationDays: 7 },
          { medicationName: 'Ibuprofen', dosage: '400mg', frequency: 'BID', durationDays: 5 },
        ],
      })
      .expect(201);
    prescriptionId = issued.body.id as string;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('issues a two-item prescription successfully', async () => {
    const rx = await request(harness.app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .expect(200);
    expect(rx.body.items).toHaveLength(2);
  });

  it.each([
    ['patient', () => harness.actors.patientA.token],
    ['issuing doctor', () => harness.actors.doctorA.token],
    ['administrator', () => harness.actors.admin.token],
    ['assigned receptionist', () => harness.actors.receptionist.token],
  ])('allows read-back by %s', async (_label, tokenFn) => {
    await request(harness.app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${tokenFn()}`)
      .expect(200);
  });

  it('allows treating doctor read-back', async () => {
    const visitB = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorB,
      patient: harness.actors.patientA,
      minute: 600,
    });
    await createMedicalRecord(harness.app, harness.actors.doctorB.token, {
      appointmentId: visitB.appointmentId,
      chiefComplaint: 'Second doctor visit',
    });

    await request(harness.app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .expect(200);
  });

  it('returns 404 for everyone else', async () => {
    const response = await request(harness.app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${harness.actors.patientB.token}`);
    expect(response.status).toBe(404);
  });
});
