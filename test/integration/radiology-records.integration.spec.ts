import request from 'supertest';

import { buildStorageKey } from '../../src/modules/storage/storage-key';
import {
  bookAppointment,
  initClinicalHarness,
  slotAt,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import { upcomingMonday } from './helpers/horizon-dates';
import { authorizeUpload, bodyText, objectExists, rustfsClient } from './helpers/direct-upload';
import {
  DEFAULT_TENANT_ID,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

describe('radiology records (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  const jpeg = Buffer.from('radiology-jpeg-bytes');

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'rad-records');
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 600),
    });
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorB.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 630),
    });
    await bookAppointment(harness.app, harness.actors.patientB.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 660),
    });
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('attaches an available scan and stores a blank impression as null', async () => {
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'scans/right-knee.jpg',
      bytes: jpeg,
    });
    const before = await harness.client.radiologyRecord.count();
    const response = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        storageKey: uploaded.storageKey,
        scanType: 'XRAY',
        bodyPart: '  Right knee  ',
        displayName: 'scans/right-knee.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: jpeg.length,
        impression: '   ',
      })
      .expect(201);
    expect(response.body).toMatchObject({
      patientId: harness.actors.patientA.id,
      authorId: harness.actors.doctorA.id,
      scanType: 'XRAY',
      bodyPart: 'Right knee',
      displayName: 'right-knee.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: jpeg.length,
      status: 'AVAILABLE',
      impression: null,
    });
    expect(response.body.download).toBeUndefined();
    expect(response.body.storageKey).toBeUndefined();
    expect(response.body.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(await harness.client.radiologyRecord.count()).toBe(before + 1);
    expect(
      await harness.client.radiologyImpressionRevision.count({
        where: { recordId: response.body.id as string },
      }),
    ).toBe(0);
  });

  it('refuses a lab-test key or a key for another patient and writes nothing', async () => {
    const before = await harness.client.radiologyRecord.count();
    const lab = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'LAB_TEST',
      mimeType: 'application/pdf',
      displayName: 'panel.pdf',
      bytes: Buffer.from('%PDF-lab'),
    });
    const wrongCategory = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.patientA.id, lab.storageKey, Buffer.from('%PDF-lab')))
      .expect(409);
    expect(bodyText(wrongCategory.body)).toBe('This file cannot be attached to the patient.');

    const other = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientB.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'other.jpg',
      bytes: jpeg,
    });
    const wrongPatient = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.patientA.id, other.storageKey, jpeg))
      .expect(409);
    expect(bodyText(wrongPatient.body)).toBe('This file cannot be attached to the patient.');
    expect(await harness.client.radiologyRecord.count()).toBe(before);
  });

  it('refuses a missing object and a user who is not a patient without writing a row', async () => {
    const before = await harness.client.radiologyRecord.count();
    const missingKey = buildStorageKey({
      tenantId: DEFAULT_TENANT_ID,
      category: 'radiology',
      patientId: harness.actors.patientA.id,
      mimeType: 'image/jpeg',
    });
    const missing = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.patientA.id, missingKey, jpeg))
      .expect(404);
    expect(bodyText(missing.body)).toBe('The file was not found.');

    const doctorKey = buildStorageKey({
      tenantId: DEFAULT_TENANT_ID,
      category: 'radiology',
      patientId: harness.actors.doctorA.id,
      mimeType: 'image/jpeg',
    });
    const notPatient = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.doctorA.id, doctorKey, jpeg))
      .expect(404);
    expect(bodyText(notPatient.body)).toBe('Radiology record not found.');
    expect(await harness.client.radiologyRecord.count()).toBe(before);
  });

  it('refuses a MIME or size that differs from the stored object', async () => {
    const before = await harness.client.radiologyRecord.count();
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'mismatch.jpg',
      bytes: jpeg,
    });
    const mismatch = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ ...attachBody(harness.actors.patientA.id, uploaded.storageKey, jpeg), sizeBytes: jpeg.length + 1 })
      .expect(409);
    expect(bodyText(mismatch.body)).toBe('The stored file does not match the declared type or size.');
    expect(await harness.client.radiologyRecord.count()).toBe(before);
  });

  it('keeps a single row when the same key is attached twice, including concurrently', async () => {
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'once.jpg',
      bytes: jpeg,
    });
    const body = attachBody(harness.actors.patientA.id, uploaded.storageKey, jpeg);
    const first = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(body)
      .expect(201);
    const second = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .send(body)
      .expect(409);
    expect(bodyText(second.body)).toBe('This file is already attached to a radiology record.');

    const raced = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'race.jpg',
      bytes: jpeg,
    });
    const raceBody = attachBody(harness.actors.patientA.id, raced.storageKey, jpeg);
    const [left, right] = await Promise.all([
      request(harness.app.getHttpServer())
        .post('/api/v1/radiology-records')
        .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
        .send(raceBody),
      request(harness.app.getHttpServer())
        .post('/api/v1/radiology-records')
        .set('Authorization', `Bearer ${harness.actors.admin.token}`)
        .send(raceBody),
    ]);
    const statuses = [left.status, right.status].sort();
    expect(statuses).toEqual([201, 409]);
    expect(await harness.client.radiologyRecord.count({ where: { storageKey: raced.storageKey } })).toBe(1);
    expect(await harness.client.radiologyRecord.count({ where: { storageKey: uploaded.storageKey } })).toBe(1);
    expect(first.body.id).toBeDefined();
  });

  it('rejects a missing scan type, a missing body part, and a scan type outside the enum', async () => {
    const before = await harness.client.radiologyRecord.count();
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'invalid-body.jpg',
      bytes: jpeg,
    });
    const body = attachBody(harness.actors.patientA.id, uploaded.storageKey, jpeg);
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ ...body, scanType: undefined })
      .expect(400);
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ ...body, bodyPart: '   ' })
      .expect(400);
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ ...body, scanType: 'PET' })
      .expect(400);
    expect(await harness.client.radiologyRecord.count()).toBe(before);
  });

  it('refuses a patient or receptionist attach and leaves the row unchanged', async () => {
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'forbidden.jpg',
      bytes: jpeg,
    });
    const before = await harness.client.radiologyRecord.count();
    const body = attachBody(harness.actors.patientA.id, uploaded.storageKey, jpeg);
    for (const token of [harness.actors.patientA.token, harness.actors.receptionist.token]) {
      const response = await request(harness.app.getHttpServer())
        .post('/api/v1/radiology-records')
        .set('Authorization', `Bearer ${token}`)
        .send(body)
        .expect(403);
      expect(bodyText(response.body)).toBe('You do not have permission to perform this action');
    }
    expect(await harness.client.radiologyRecord.count()).toBe(before);
  });

  it('keeps impression history for the author, refuses a treating non-author, and hides the row from an unrelated doctor', async () => {
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientB.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'hidden.jpg',
      bytes: jpeg,
    });
    const hidden = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.patientB.id, uploaded.storageKey, jpeg))
      .expect(201);
    const unrelated = await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${hidden.body.id}/impression`)
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({ impression: 'no' })
      .expect(404);
    expect(bodyText(unrelated.body)).toBe('Radiology record not found.');

    const ownedUpload = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'history.jpg',
      bytes: jpeg,
    });
    const owned = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.patientA.id, ownedUpload.storageKey, jpeg))
      .expect(201);
    const recordId = owned.body.id as string;

    const treating = await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${recordId}/impression`)
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({ impression: 'I did not author this' })
      .expect(403);
    expect(bodyText(treating.body)).toBe('You do not have permission to perform this action');

    const replaced = await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${recordId}/impression`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ impression: 'No fracture seen.' })
      .expect(200);
    expect(replaced.body.impression).toBe('No fracture seen.');
    expect(replaced.body.download).toBeUndefined();
    const firstRevision = await harness.client.radiologyImpressionRevision.findMany({
      where: { recordId },
      orderBy: { createdAt: 'asc' },
    });
    expect(firstRevision).toHaveLength(1);
    expect(firstRevision[0]?.impression).toBeNull();

    const cleared = await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${recordId}/impression`)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .send({ impression: '' })
      .expect(200);
    expect(cleared.body.impression).toBeNull();
    const revisions = await harness.client.radiologyImpressionRevision.findMany({
      where: { recordId },
      orderBy: { createdAt: 'asc' },
    });
    expect(revisions.map((row) => row.impression)).toEqual([null, 'No fracture seen.']);
  });

  it('archives and restores, treats the current status as a no-op, and leaves the object in storage', async () => {
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'archive.jpg',
      bytes: jpeg,
    });
    const created = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.patientA.id, uploaded.storageKey, jpeg))
      .expect(201);
    const recordId = created.body.id as string;
    const archived = await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${recordId}/status`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);
    expect(archived.body.status).toBe('ARCHIVED');
    const revisionsBefore = await harness.client.radiologyImpressionRevision.count({ where: { recordId } });
    const again = await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${recordId}/status`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);
    expect(again.body.status).toBe('ARCHIVED');
    expect(await harness.client.radiologyImpressionRevision.count({ where: { recordId } })).toBe(
      revisionsBefore,
    );
    const restored = await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${recordId}/status`)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .send({ status: 'AVAILABLE' })
      .expect(200);
    expect(restored.body.status).toBe('AVAILABLE');
    const client = rustfsClient(appRef!.infra.rustfs);
    try {
      expect(await objectExists(client, appRef!.infra.rustfs.getBucket(), uploaded.storageKey)).toBe(true);
    } finally {
      client.destroy();
    }
  });

  it('writes no row when RustFS is unreachable during attach', async () => {
    const uploaded = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'offline.jpg',
      bytes: jpeg,
    });
    const before = await harness.client.radiologyRecord.count();
    await appRef?.infra.rustfs.stop();
    const response = await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(attachBody(harness.actors.patientA.id, uploaded.storageKey, jpeg))
      .expect(503);
    expect(bodyText(response.body)).toBe(
      'File storage is temporarily unavailable. Please try again shortly.',
    );
    expect(await harness.client.radiologyRecord.count()).toBe(before);
  });

  function attachBody(patientId: string, storageKey: string, bytes: Buffer) {
    return {
      patientId,
      storageKey,
      scanType: 'XRAY',
      bodyPart: 'Right knee',
      displayName: 'right-knee.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: bytes.length,
    };
  }
});
