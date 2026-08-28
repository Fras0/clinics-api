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

describe('medical record amendments — US1 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let recordId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'amend');
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  beforeEach(async () => {
    const { appointmentId } = await seedInProgressVisit(harness);
    const created = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId,
      chiefComplaint: 'Initial complaint',
      diagnosis: 'Initial diagnosis',
    });
    recordId = created.id;
  });

  it('amends in-window and captures a revision with previous content', async () => {
    await request(harness.app.getHttpServer())
      .patch(`${MEDICAL_RECORDS_URL}/${recordId}`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ diagnosis: 'Updated diagnosis' })
      .expect(200);

    const revisions = await request(harness.app.getHttpServer())
      .get(`${MEDICAL_RECORDS_URL}/${recordId}/revisions`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);

    expect(revisions.body).toHaveLength(1);
    expect(revisions.body[0]).toMatchObject({
      revisionNumber: 1,
      diagnosis: 'Initial diagnosis',
      chiefComplaint: 'Initial complaint',
    });

    const current = await request(harness.app.getHttpServer())
      .get(`${MEDICAL_RECORDS_URL}/${recordId}`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);
    expect(current.body.diagnosis).toBe('Updated diagnosis');
  });

  it('rejects amendment after the window and accepts an addendum instead', async () => {
    await harness.client.medicalRecord.update({
      where: { id: recordId },
      data: { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) },
    });

    const closed = await request(harness.app.getHttpServer())
      .patch(`${MEDICAL_RECORDS_URL}/${recordId}`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ diagnosis: 'Too late' });
    expect(closed.status).toBe(409);
    expect(closed.body.message).toBe(
      'The amendment window has closed. Append an addendum instead.',
    );

    await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/addenda`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ body: 'Post-window clarification' })
      .expect(201);

    const record = await request(harness.app.getHttpServer())
      .get(`${MEDICAL_RECORDS_URL}/${recordId}`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);
    expect(record.body.addenda).toHaveLength(1);
    expect(record.body.addenda[0].body).toBe('Post-window clarification');
    expect(record.body.diagnosis).toBe('Initial diagnosis');
  });

  it('reconstructs four versions after three amendments (SC-005)', async () => {
    const diagnoses = ['Version 2', 'Version 3', 'Version 4'];
    for (const diagnosis of diagnoses) {
      await request(harness.app.getHttpServer())
        .patch(`${MEDICAL_RECORDS_URL}/${recordId}`)
        .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
        .send({ diagnosis })
        .expect(200);
    }

    const revisions = await request(harness.app.getHttpServer())
      .get(`${MEDICAL_RECORDS_URL}/${recordId}/revisions`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);

    expect(revisions.body).toHaveLength(3);
    expect(revisions.body.map((r: { diagnosis: string }) => r.diagnosis)).toEqual([
      'Initial diagnosis',
      'Version 2',
      'Version 3',
    ]);

    const current = await request(harness.app.getHttpServer())
      .get(`${MEDICAL_RECORDS_URL}/${recordId}`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);
    expect(current.body.diagnosis).toBe('Version 4');
  });
});
