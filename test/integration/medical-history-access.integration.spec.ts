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
  seedInProgressVisit,
  type ClinicalHarness,
} from './helpers/clinical-fixture';

const HISTORY_URL = (patientId: string) => `/api/v1/patients/${patientId}/medical-history`;

describe('medical history access — US2 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'history-access');

    const visitA = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });
    await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visitA.appointmentId,
      chiefComplaint: 'Patient A cough',
      diagnosis: 'Post-viral',
      clinicalNotes: 'Rest advised',
      vitals: { pulseBpm: 72 },
    });

    const visitB = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorB,
      patient: harness.actors.patientB,
      minute: 570,
    });
    await createMedicalRecord(harness.app, harness.actors.doctorB.token, {
      appointmentId: visitB.appointmentId,
      chiefComplaint: 'Patient B headache',
      diagnosis: 'Tension headache',
    });
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('allows patient self, treating doctor, and administrator full access (SC-001)', async () => {
    for (const token of [
      harness.actors.patientA.token,
      harness.actors.doctorA.token,
      harness.actors.admin.token,
    ]) {
      const response = await request(harness.app.getHttpServer())
        .get(HISTORY_URL(harness.actors.patientA.id))
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body.items[0].chiefComplaint).toBe('Patient A cough');
    }
  });

  it('returns 404 for cross-patient and untreating doctor without disclosure (FR-012)', async () => {
    const crossPatient = await request(harness.app.getHttpServer())
      .get(HISTORY_URL(harness.actors.patientB.id))
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`);
    expect(crossPatient.status).toBe(404);
    expect(crossPatient.body.message).toBe('Medical history not found.');

    const untreating = await request(harness.app.getHttpServer())
      .get(HISTORY_URL(harness.actors.patientA.id))
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`);
    expect(untreating.status).toBe(404);
    expect(untreating.body.message).toBe('Medical history not found.');
  });

  it('returns non-clinical projection for receptionist — clinical fields absent, not null (FR-011)', async () => {
    const response = await request(harness.app.getHttpServer())
      .get(HISTORY_URL(harness.actors.patientA.id))
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .expect(200);

    const entry = response.body.items[0];
    expect(entry.recordId).toBeDefined();
    expect(entry.visitDate).toBeDefined();
    expect(entry.doctor).toBeDefined();
    expect(entry.clinic).toBeDefined();

    for (const field of [
      'chiefComplaint',
      'diagnosis',
      'clinicalNotes',
      'vitals',
      'prescriptions',
    ] as const) {
      expect(entry).not.toHaveProperty(field);
    }
  });
});
