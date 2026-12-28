import { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';

import { buildStorageKey } from '../../src/modules/storage/storage-key';
import { bookAppointment, initClinicalHarness, slotAt, type ClinicalHarness } from './helpers/clinical-fixture';
import { upcomingMonday } from './helpers/horizon-dates';
import { bodyText, putRawObject, putSigned, rustfsClient, withDeclaredTypeBytes } from './helpers/direct-upload';
import {
  DEFAULT_TENANT_ID,
  bootAppAgainst,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

describe('storage upload permissions (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let s3: S3Client;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'storage');
    s3 = rustfsClient(appRef.infra.rustfs);
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 540),
    });
  });

  afterAll(async () => {
    s3.destroy();
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('issues a JPEG permission, accepts the exact PUT, and confirms the object', async () => {
    const bytes = withDeclaredTypeBytes('image/jpeg', Buffer.from('jpeg-payload-right-knee'));
    const started = Date.now();
    const response = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        category: 'RADIOLOGY',
        mimeType: 'image/jpeg',
        sizeBytes: bytes.length,
        displayName: 'scans/right-knee.jpg',
      })
      .expect(201);

    expect(response.body.method).toBe('PUT');
    expect(response.body.storageKey).toMatch(
      new RegExp(`^radiology/${harness.actors.patientA.id}/[0-9a-f-]{36}\\.jpg$`),
    );
    expect(String(response.body.uploadUrl)).toMatch(/^https?:\/\//);
    expect(response.body.headers).toEqual({
      'Content-Type': 'image/jpeg',
      'Content-Length': String(bytes.length),
    });
    expect(response.body.displayName).toBe('right-knee.jpg');
    const expiresIn = new Date(response.body.expiresAt as string).getTime() - Date.now();
    expect(expiresIn).toBeGreaterThan(14 * 60 * 1000);
    expect(expiresIn).toBeLessThan(16 * 60 * 1000);

    const put = await putSigned(
      response.body.uploadUrl as string,
      response.body.headers as Record<string, string>,
      bytes,
    );
    expect(put.ok).toBe(true);

    const confirmed = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey: response.body.storageKey })
      .expect(200);
    expect(confirmed.body).toMatchObject({
      storageKey: response.body.storageKey,
      category: 'RADIOLOGY',
      patientId: harness.actors.patientA.id,
      mimeType: 'image/jpeg',
      sizeBytes: bytes.length,
    });
    expect(Date.now() - started).toBeLessThan(60_000);

    const storedNames = await harness.client.radiologyRecord.findMany({
      select: { displayName: true },
    });
    expect(storedNames.map((row) => row.displayName)).not.toContain('right-knee.jpg');
  });

  it('returns a new key when the display name is reused', async () => {
    const first = await permission('same-name.jpg');
    const second = await permission('same-name.jpg');
    expect(first.storageKey).not.toBe(second.storageKey);
  });

  it('lets a receptionist with a non-cancelled clinic appointment permission a lab-test PDF', async () => {
    const bytes = withDeclaredTypeBytes('application/pdf', Buffer.from('%PDF-1.4 lab'));
    const response = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        category: 'LAB_TEST',
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        displayName: 'panel.pdf',
      })
      .expect(201);
    expect(String(response.body.storageKey)).toMatch(/\.pdf$/);
    const put = await putSigned(
      response.body.uploadUrl as string,
      response.body.headers as Record<string, string>,
      bytes,
    );
    expect(put.ok).toBe(true);
    const confirmed = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({ storageKey: response.body.storageKey })
      .expect(200);
    expect(confirmed.body.category).toBe('LAB_TEST');
    expect(confirmed.body.mimeType).toBe('application/pdf');
  });

  it('hides the patient from a receptionist who has no appointment with them', async () => {
    const response = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({
        patientId: harness.actors.patientB.id,
        category: 'LAB_TEST',
        mimeType: 'application/pdf',
        sizeBytes: 12,
        displayName: 'panel.pdf',
      })
      .expect(404);
    expect(bodyText(response.body)).toBe('The file was not found.');
  });

  it('refuses a patient with 403', async () => {
    const response = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        category: 'RADIOLOGY',
        mimeType: 'image/jpeg',
        sizeBytes: 8,
        displayName: 'self.jpg',
      })
      .expect(403);
    expect(bodyText(response.body)).toBe('You do not have permission to perform this action');
  });

  it('issues no permission for a missing id, a non-patient, a disallowed MIME, or a bad size', async () => {
    const base = {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      sizeBytes: 8,
      displayName: 'knee.jpg',
    };
    const missing = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ ...base, patientId: undefined })
      .expect(400);
    expect(missing.body.uploadUrl).toBeUndefined();

    const doctorAsPatient = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ ...base, patientId: harness.actors.doctorA.id })
      .expect(404);
    expect(bodyText(doctorAsPatient.body)).toBe('The file was not found.');

    const gif = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ ...base, mimeType: 'image/gif' })
      .expect(400);
    expect(bodyText(gif.body)).toContain('Only JPEG, PNG, and PDF files are allowed.');

    for (const sizeBytes of [0, -1, 52_428_801]) {
      const rejected = await request(harness.app.getHttpServer())
        .post('/api/v1/storage/upload-permissions')
        .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
        .send({ ...base, sizeBytes })
        .expect(400);
      expect(rejected.body.uploadUrl).toBeUndefined();
      expect(bodyText(rejected.body)).toContain('The file is empty or larger than the allowed size.');
    }
  });

  it('rejects a PUT with the wrong Content-Type and then fails confirm', async () => {
    const bytes = Buffer.from('not-the-signed-type');
    const granted = await permission('typed.jpg', bytes);
    const rejected = await putSigned(
      granted.uploadUrl,
      { 'Content-Type': 'text/plain', 'Content-Length': String(bytes.length) },
      bytes,
    );
    const confirmed = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey: granted.storageKey });
    expect(confirmed.status).not.toBe(200);
    if (rejected.ok) {
      expect(confirmed.status).toBe(409);
      expect(bodyText(confirmed.body)).toBe(
        'The stored file does not match the declared type or size.',
      );
    } else {
      expect(confirmed.status).toBe(404);
      expect(bodyText(confirmed.body)).toBe('The file was not found.');
    }
  });

  it('reports a mismatch when an object exists with a different type', async () => {
    const key = buildStorageKey({
      tenantId: DEFAULT_TENANT_ID,
      category: 'radiology',
      patientId: harness.actors.patientA.id,
      mimeType: 'image/jpeg',
    });
    const bytes = Buffer.from('png-bytes-masquerading');
    await putRawObject(s3, appRef!.infra.rustfs.getBucket(), key, bytes, 'image/png');
    const confirmed = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey: key })
      .expect(409);
    expect(bodyText(confirmed.body)).toBe('The stored file does not match the declared type or size.');
  });

  it('cannot confirm a permission after a one-second expiry, and the next key is new', async () => {
    const app = appRef;
    if (app === undefined) {
      throw new Error('app missing');
    }
    const shortLived = await bootAppAgainst(app.infra, { STORAGE_PRESIGN_EXPIRY_SECONDS: '1' });
    try {
      const bytes = Buffer.from('expires-quickly');
      const granted = await request(shortLived.getHttpServer())
        .post('/api/v1/storage/upload-permissions')
        .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
        .send({
          patientId: harness.actors.patientA.id,
          category: 'RADIOLOGY',
          mimeType: 'image/png',
          sizeBytes: bytes.length,
          displayName: 'brief.png',
        })
        .expect(201);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const put = await putSigned(
        granted.body.uploadUrl as string,
        granted.body.headers as Record<string, string>,
        bytes,
      );
      expect(put.ok).toBe(false);
      const confirmed = await request(shortLived.getHttpServer())
        .post('/api/v1/storage/files/confirm')
        .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
        .send({ storageKey: granted.body.storageKey });
      expect(confirmed.status).not.toBe(200);
      const next = await request(shortLived.getHttpServer())
        .post('/api/v1/storage/upload-permissions')
        .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
        .send({
          patientId: harness.actors.patientA.id,
          category: 'RADIOLOGY',
          mimeType: 'image/png',
          sizeBytes: bytes.length,
          displayName: 'brief.png',
        })
        .expect(201);
      expect(next.body.storageKey).not.toBe(granted.body.storageKey);
    } finally {
      await shortLived.close();
    }
  });

  it('confirms a file at or under 10 MB in under a minute', async () => {
    const bytes = Buffer.from(withDeclaredTypeBytes('image/jpeg', Buffer.alloc(1024 * 1024, 7)));
    const started = Date.now();
    const granted = await permission('under-ten-mb.jpg', bytes);
    const put = await putSigned(granted.uploadUrl, granted.headers, bytes);
    expect(put.ok).toBe(true);
    await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey: granted.storageKey })
      .expect(200);
    expect(Date.now() - started).toBeLessThan(60_000);
  });

  it('does not call storage for an out-of-scope confirm, even when RustFS is down', async () => {
    const key = buildStorageKey({
      tenantId: DEFAULT_TENANT_ID,
      category: 'radiology',
      patientId: harness.actors.patientB.id,
      mimeType: 'image/jpeg',
    });
    await appRef?.infra.rustfs.stop();
    const hidden = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({ storageKey: key })
      .expect(404);
    expect(bodyText(hidden.body)).toBe('The file was not found.');
    const unreachable = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        category: 'RADIOLOGY',
        mimeType: 'image/jpeg',
        sizeBytes: 4,
        displayName: 'offline.jpg',
      })
      .expect(503);
    expect(bodyText(unreachable.body)).toBe(
      'File storage is temporarily unavailable. Please try again shortly.',
    );
  });

  function permission(displayName: string, bytes = Buffer.from('named-bytes')) {
    return request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        category: 'RADIOLOGY',
        mimeType: displayName.endsWith('.png') ? 'image/png' : 'image/jpeg',
        sizeBytes: bytes.length,
        displayName,
      })
      .expect(201)
      .then((response) => ({
        storageKey: response.body.storageKey as string,
        uploadUrl: response.body.uploadUrl as string,
        headers: response.body.headers as Record<string, string>,
      }));
  }
});
