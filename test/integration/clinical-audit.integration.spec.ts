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

describe('clinical access audit — US2/US3/US4 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let recordId = '';
  let prescriptionId = '';
  let followUpId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'audit');

    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Audit test visit',
    });
    recordId = record.id;

    const rx = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        items: [{ medicationName: 'Paracetamol', dosage: '500mg', frequency: 'TID', durationDays: 5 }],
      })
      .expect(201);
    prescriptionId = rx.body.id as string;

    const followUp = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/follow-up`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ timeframeDays: 14, reason: 'Review progress' })
      .expect(201);
    followUpId = followUp.body.id as string;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  async function auditCount(): Promise<number> {
    return harness.client.clinicalAccessAudit.count();
  }

  it('writes zero entries for granted patient self-history (FR-034)', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientA.id}/medical-history`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);
    expect(await auditCount()).toBe(before);
  });

  it('writes exactly one REFUSED entry for cross-patient history attempt', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientB.id}/medical-history`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(404);
    expect(await auditCount()).toBe(before + 1);
    const entry = await harness.client.clinicalAccessAudit.findFirst({
      where: { requesterId: harness.actors.patientA.id, outcome: 'REFUSED' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(entry?.resource).toBe('MEDICAL_HISTORY');
  });

  it('writes exactly one GRANTED entry for treating doctor history read', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientA.id}/medical-history`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .expect(200);
    expect(await auditCount()).toBe(before + 1);
  });

  it('writes exactly one audit entry for a multi-query history page', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientA.id}/medical-history`)
      .query({ page: 1, pageSize: 20 })
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .expect(200);
    expect(await auditCount()).toBe(before + 1);
  });

  it('writes one GRANTED entry for receptionist prescription read', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .expect(200);
    expect(await auditCount()).toBe(before + 1);
  });

  it('writes zero entries for patient reading own prescription', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);
    expect(await auditCount()).toBe(before);
  });

  it('writes one REFUSED entry for untreating doctor record read', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`${MEDICAL_RECORDS_URL}/${recordId}`)
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .expect(404);
    expect(await auditCount()).toBe(before + 1);
  });

  it('writes one GRANTED entry for follow-up read by receptionist', async () => {
    const before = await auditCount();
    await request(harness.app.getHttpServer())
      .get(`/api/v1/follow-ups/${followUpId}`)
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .expect(200);
    expect(await auditCount()).toBe(before + 1);
  });
});
