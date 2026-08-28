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

describe('follow-ups — US4 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let recordId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'followups');
  });

  beforeEach(async () => {
    const visit = await seedInProgressVisit(harness);
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Follow-up test',
    });
    recordId = record.id;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('flags a follow-up and rejects duplicate open follow-up', async () => {
    await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/follow-up`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ timeframeDays: 14, reason: 'Review in two weeks' })
      .expect(201);

    const duplicate = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/follow-up`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ timeframeDays: 7, reason: 'Another flag' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe('This visit already has an open follow-up.');
  });

  it('rejects invalid timeframes', async () => {
    for (const timeframeDays of [0, -5]) {
      const response = await request(harness.app.getHttpServer())
        .post(`${MEDICAL_RECORDS_URL}/${recordId}/follow-up`)
        .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
        .send({ timeframeDays, reason: 'Invalid' });
      expect(response.status).toBe(400);
    }
  });

  it('scopes pending queue per role and denies patients', async () => {
    await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/follow-up`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ timeframeDays: 14, reason: 'Queue test' })
      .expect(201);

    const receptionistQueue = await request(harness.app.getHttpServer())
      .get('/api/v1/follow-ups/pending')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .expect(200);
    expect(receptionistQueue.body.items.length).toBeGreaterThan(0);
    expect(receptionistQueue.body.items[0].clinicId).toBe(harness.actors.clinicId);

    await request(harness.app.getHttpServer())
      .get('/api/v1/follow-ups/pending')
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(403);
  });

  it('shows overdue pending entries rather than hiding them (FR-027)', async () => {
    const flagged = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${recordId}/follow-up`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ timeframeDays: 7, reason: 'Overdue test' })
      .expect(201);

    await harness.client.followUp.update({
      where: { id: flagged.body.id as string },
      data: { recommendedDate: new Date('2026-08-01T00:00:00.000Z') },
    });

    const queue = await request(harness.app.getHttpServer())
      .get('/api/v1/follow-ups/pending')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .expect(200);

    const overdue = queue.body.items.find(
      (item: { id: string }) => item.id === flagged.body.id,
    );
    expect(overdue?.overdue).toBe(true);
  });
});
