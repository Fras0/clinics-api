import request from 'supertest';

import {
  bookAppointment,
  initClinicalHarness,
  setAppointmentStatus,
  slotAt,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import { upcomingMonday } from './helpers/horizon-dates';
import { putSigned } from './helpers/direct-upload';
import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);

describe('doctor write scope (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    harness = await initClinicalHarness(appRef, 'write-scope');
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 540),
    });
    const cancelledId = await bookAppointment(harness.app, harness.actors.patientB.token, {
      doctorId: harness.actors.doctorB.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 570),
    });
    await setAppointmentStatus(
      harness.app,
      harness.actors.doctorB.token,
      cancelledId,
      'CANCELLED',
    );
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  async function permission(token: string, patientId: string) {
    return request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        category: 'RADIOLOGY',
        mimeType: 'image/jpeg',
        sizeBytes: JPEG.length,
        displayName: 'scope.jpg',
      });
  }

  it('lets the treating doctor upload, confirm, attach radiology, and create a diagram', async () => {
    const issued = await permission(harness.actors.doctorA.token, harness.actors.patientA.id);
    expect(issued.status).toBe(201);
    const put = await putSigned(
      issued.body.uploadUrl as string,
      issued.body.headers as Record<string, string>,
      JPEG,
    );
    expect(put.ok).toBe(true);
    await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey: issued.body.storageKey })
      .expect(200);
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        storageKey: issued.body.storageKey,
        scanType: 'XRAY',
        bodyPart: 'Knee',
        displayName: 'scope.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: JPEG.length,
      })
      .expect(201);
    await request(harness.app.getHttpServer())
      .post('/api/v1/diagnostic-diagrams')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        testName: 'Scope chart',
        category: 'BAR_CHART',
        recordedAt: '2026-11-14T08:00:00.000Z',
        items: [{ label: 'A', value: 1 }],
      })
      .expect(201);
  });

  it('refuses an untreated doctor and a cancelled-only doctor without creating rows', async () => {
    const beforePermissions = await harness.client.radiologyRecord.count();
    const beforeDiagrams = await harness.client.diagnosticDiagram.count();

    const untreated = await permission(harness.actors.doctorB.token, harness.actors.patientA.id);
    expect(untreated.status).toBe(404);

    const cancelledOnly = await permission(
      harness.actors.doctorB.token,
      harness.actors.patientB.id,
    );
    expect(cancelledOnly.status).toBe(404);

    await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({ storageKey: `radiology/${harness.actors.patientA.id}/00000000-0000-4000-8000-000000000001.jpg` })
      .expect(404);

    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        storageKey: `radiology/${harness.actors.patientA.id}/00000000-0000-4000-8000-000000000001.jpg`,
        scanType: 'XRAY',
        bodyPart: 'Knee',
        displayName: 'scope.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: JPEG.length,
      })
      .expect(404);

    await request(harness.app.getHttpServer())
      .post('/api/v1/diagnostic-diagrams')
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        testName: 'Blocked chart',
        category: 'BAR_CHART',
        recordedAt: '2026-11-14T08:00:00.000Z',
        items: [{ label: 'A', value: 1 }],
      })
      .expect(404);

    expect(await harness.client.radiologyRecord.count()).toBe(beforePermissions);
    expect(await harness.client.diagnosticDiagram.count()).toBe(beforeDiagrams);
  });

  it('still allows an administrator and a receptionist with a clinic appointment', async () => {
    const adminIssued = await permission(harness.actors.admin.token, harness.actors.patientA.id);
    expect(adminIssued.status).toBe(201);

    const receptionistIssued = await permission(
      harness.actors.receptionist.token,
      harness.actors.patientA.id,
    );
    expect(receptionistIssued.status).toBe(201);

    const receptionistDenied = await permission(
      harness.actors.receptionist.token,
      harness.actors.patientB.id,
    );
    expect(receptionistDenied.status).toBe(404);
  });

  it('still refuses a patient', async () => {
    const denied = await permission(harness.actors.patientA.token, harness.actors.patientA.id);
    expect(denied.status).toBe(403);
  });
});
