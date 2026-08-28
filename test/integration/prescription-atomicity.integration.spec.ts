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

describe('prescription atomicity — SC-006 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let recordId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'rx-atomic');
  });

  beforeEach(async () => {
    const visit = await seedInProgressVisit(harness);
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Atomicity test',
    });
    recordId = record.id;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  async function itemCount(): Promise<number> {
    return harness.client.prescriptionItem.count();
  }

  it('leaves zero items after empty items array', async () => {
    const before = await itemCount();
    await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ items: [] });
    expect(await itemCount()).toBe(before);
  });

  it('leaves zero items after durationDays: 0', async () => {
    const before = await itemCount();
    await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        items: [{ medicationName: 'Drug', dosage: '1mg', frequency: 'OD', durationDays: 0 }],
      });
    expect(await itemCount()).toBe(before);
  });

  it('leaves zero items after missing dosage', async () => {
    const before = await itemCount();
    await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        items: [{ medicationName: 'Drug', frequency: 'OD', durationDays: 5 }],
      });
    expect(await itemCount()).toBe(before);
  });

  it('leaves zero items when a valid first item is followed by an invalid second', async () => {
    const before = await itemCount();
    await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/prescriptions`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        items: [
          { medicationName: 'Valid', dosage: '10mg', frequency: 'OD', durationDays: 7 },
          { medicationName: 'Invalid', dosage: '5mg', frequency: 'BID', durationDays: 0 },
        ],
      });
    expect(await itemCount()).toBe(before);
  });
});
