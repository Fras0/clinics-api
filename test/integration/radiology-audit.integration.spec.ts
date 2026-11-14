import request from 'supertest';

import {
  bookAppointment,
  initClinicalHarness,
  provisionUser,
  slotAt,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import { upcomingMonday } from './helpers/horizon-dates';
import { authorizeUpload } from './helpers/direct-upload';
import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

describe('radiology and diagram clinical audit (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let patientId = '';
  let unrelatedToken = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'rad-audit');
    patientId = harness.actors.patientA.id;
    const unrelated = await provisionUser(
      harness.app,
      harness.tokens,
      'DOCTOR',
      'rad-audit-doctor-c@example.com',
    );
    unrelatedToken = unrelated.token;
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 660),
    });
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('writes no audit row for upload, confirm, attach, impression replacement, or archive', async () => {
    const bytes = Buffer.from('audit-scan');
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'audit.jpg',
      bytes,
    });
    const second = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'audit-2.jpg',
      bytes,
    });
    const created = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(scan(uploaded.storageKey, bytes))
      .expect(201);
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(scan(second.storageKey, bytes, 'audit-2.jpg'))
      .expect(201);
    await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${created.body.id}/impression`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ impression: 'Noted.' })
      .expect(200);
    await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${created.body.id}/status`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);
    expect(await count('RADIOLOGY_RECORD')).toBe(0);
  });

  it('writes one GRANTED entry for a treating-doctor page and one for an administrator page', async () => {
    await list(harness.actors.doctorA.token, patientId).expect(200);
    expect(await count('RADIOLOGY_RECORD', 'GRANTED')).toBe(1);
    await list(harness.actors.admin.token, patientId).expect(200);
    expect(await count('RADIOLOGY_RECORD', 'GRANTED')).toBe(2);
    expect(await count('RADIOLOGY_RECORD')).toBe(2);
  });

  it('writes one REFUSED entry for a cross-patient read and for an unrelated doctor', async () => {
    await list(harness.actors.patientB.token, patientId).expect(404);
    await list(unrelatedToken, patientId).expect(404);
    expect(await count('RADIOLOGY_RECORD', 'REFUSED')).toBe(2);
  });

  it('writes nothing when a patient reads their own page, and one entry for the whole page', async () => {
    const before = await count('RADIOLOGY_RECORD');
    await list(harness.actors.patientA.token, patientId).expect(200);
    expect(await count('RADIOLOGY_RECORD')).toBe(before);
    const granted = await harness.client.clinicalAccessAudit.count({
      where: { resource: 'RADIOLOGY_RECORD', outcome: 'GRANTED', requesterId: harness.actors.doctorA.id },
    });
    expect(granted).toBe(1);
  });

  it('audits diagram reads once and does not audit diagram creation or a patient self-read', async () => {
    const created = await request(harness.app.getHttpServer())
      .post('/api/v1/diagnostic-diagrams')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId,
        testName: 'Fasting glucose',
        category: 'LINE_CHART',
        recordedAt: '2026-11-01T08:00:00.000Z',
        points: [{ measuredAt: '2026-11-01T08:00:00.000Z', value: 5.4 }],
      })
      .expect(201);
    expect(created.body.id).toBeDefined();
    expect(await count('DIAGNOSTIC_DIAGRAM')).toBe(0);

    await diagramList(harness.actors.doctorA.token, patientId).expect(200);
    expect(await count('DIAGNOSTIC_DIAGRAM', 'GRANTED')).toBe(1);
    await diagramList(harness.actors.admin.token, patientId).expect(200);
    expect(await count('DIAGNOSTIC_DIAGRAM', 'GRANTED')).toBe(2);

    const beforePatient = await count('DIAGNOSTIC_DIAGRAM');
    await diagramList(harness.actors.patientA.token, patientId).expect(200);
    expect(await count('DIAGNOSTIC_DIAGRAM')).toBe(beforePatient);

    await diagramList(harness.actors.patientB.token, patientId).expect(404);
    await diagramList(unrelatedToken, patientId).expect(404);
    expect(await count('DIAGNOSTIC_DIAGRAM', 'REFUSED')).toBe(2);
  });

  function list(token: string, id: string) {
    return request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${id}/radiology-records`)
      .set('Authorization', `Bearer ${token}`);
  }

  function diagramList(token: string, id: string) {
    return request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${id}/diagnostic-diagrams`)
      .set('Authorization', `Bearer ${token}`);
  }

  function scan(storageKey: string, bytes: Buffer, displayName = 'audit.jpg') {
    return {
      patientId,
      storageKey,
      scanType: 'XRAY',
      bodyPart: 'Chest',
      displayName,
      mimeType: 'image/jpeg',
      sizeBytes: bytes.length,
    };
  }

  function count(resource: string, outcome?: 'GRANTED' | 'REFUSED') {
    return harness.client.clinicalAccessAudit.count({
      where: { resource, ...(outcome !== undefined ? { outcome } : {}) },
    });
  }
});
