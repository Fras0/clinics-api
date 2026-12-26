import { PrismaClient } from '@prisma/client';
import request from 'supertest';

import {
  bookAppointment,
  initClinicalHarness,
  provisionUser,
  setAppointmentStatus,
  slotAt,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import { upcomingMonday } from './helpers/horizon-dates';
import { authorizeUpload, bodyText, withDeclaredTypeBytes } from './helpers/direct-upload';
import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

describe('radiology access and downloads (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let unrelatedDoctorToken = '';
  let firstUrl = '';
  const firstBytes: Buffer = Buffer.from('first-scan');
  const secondBytes = Buffer.from('second-scan-bytes');

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'rad-access');
    const unrelated = await provisionUser(
      harness.app,
      harness.tokens,
      'DOCTOR',
      'rad-access-doctor-c@example.com',
    );
    unrelatedDoctorToken = unrelated.token;
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 630),
    });
    const older = await authorizeUpload(harness.app, harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/jpeg',
      displayName: 'older.jpg',
      bytes: firstBytes,
    });
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send(scan(older.storageKey, firstBytes, 'older.jpg'))
      .expect(201);
    const doctorBAppointment = await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorB.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 660),
    });
    const newer = await authorizeUpload(harness.app, harness.actors.doctorB.token, {
      patientId: harness.actors.patientA.id,
      category: 'RADIOLOGY',
      mimeType: 'image/png',
      displayName: 'newer.png',
      bytes: secondBytes,
    });
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorB.token}`)
      .send({
        ...scan(newer.storageKey, secondBytes, 'newer.png'),
        mimeType: 'image/png',
        scanType: 'MRI',
      })
      .expect(201);
    await setAppointmentStatus(
      harness.app,
      harness.actors.doctorB.token,
      doctorBAppointment,
      'CANCELLED',
    );
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('shows a patient only their own rows and answers 404 to another patient', async () => {
    const own = await list(harness.actors.patientA.token, harness.actors.patientA.id);
    expect(own.status).toBe(200);
    expect(own.body.total).toBe(2);
    const foreign = await list(harness.actors.patientB.token, harness.actors.patientA.id);
    expect(foreign.status).toBe(404);
    expect(bodyText(foreign.body)).toBe('Radiology record not found.');
  });

  it('shows every row to a treating doctor and an administrator, and only authored rows to the other doctor', async () => {
    const treating = await list(harness.actors.doctorA.token, harness.actors.patientA.id);
    expect(treating.status).toBe(200);
    expect(treating.body.total).toBe(2);
    const admin = await list(harness.actors.admin.token, harness.actors.patientA.id);
    expect(admin.body.total).toBe(2);
    const authorOnly = await list(harness.actors.doctorB.token, harness.actors.patientA.id);
    expect(authorOnly.status).toBe(200);
    expect(authorOnly.body.total).toBe(1);
    expect(authorOnly.body.items[0].displayName).toBe('newer.png');
    const neither = await list(unrelatedDoctorToken, harness.actors.patientA.id);
    expect(neither.status).toBe(404);
    expect(bodyText(neither.body)).toBe('Radiology record not found.');
  });

  it('refuses a receptionist and returns an empty page for a patient with no rows', async () => {
    const receptionist = await list(harness.actors.receptionist.token, harness.actors.patientA.id);
    expect(receptionist.status).toBe(403);
    expect(bodyText(receptionist.body)).toBe('You do not have permission to perform this action');
    const empty = await list(harness.actors.patientB.token, harness.actors.patientB.id);
    expect(empty.status).toBe(200);
    expect(empty.body.items).toEqual([]);
    expect(empty.body.total).toBe(0);
  });

  it('orders newest recordedAt first, caps page size, and counts every row', async () => {
    const started = Date.now();
    const page = await list(harness.actors.patientA.token, harness.actors.patientA.id);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(page.body.pageSize).toBe(20);
    expect(page.body.total).toBe(2);
    expect(page.body.items.map((item: { displayName: string }) => item.displayName)).toEqual([
      'newer.png',
      'older.jpg',
    ]);
    const tooBig = await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientA.id}/radiology-records`)
      .query({ pageSize: 101 })
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(400);
    expect(bodyText(tooBig.body)).toContain('Page size must not exceed 100');
  });

  it('downloads archived bytes under the cleaned display name and issues a fresh URL each time', async () => {
    const record = await harness.client.radiologyRecord.findFirstOrThrow({
      where: { patientId: harness.actors.patientA.id, displayName: 'older.jpg' },
    });
    await request(harness.app.getHttpServer())
      .patch(`/api/v1/radiology-records/${record.id}/status`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);

    const first = await list(harness.actors.patientA.token, harness.actors.patientA.id);
    const archived = (first.body.items as Array<{ displayName: string; download: { url: string } }>).find(
      (item) => item.displayName === 'older.jpg',
    );
    expect(archived).toBeDefined();
    firstUrl = archived?.download.url ?? '';
    const downloaded = await fetch(firstUrl);
    expect(downloaded.status).toBe(200);
    expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(
      withDeclaredTypeBytes('image/jpeg', firstBytes),
    );
    expect(downloaded.headers.get('content-disposition')).toContain('older.jpg');

    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const second = await list(harness.actors.patientA.token, harness.actors.patientA.id);
    const again = (second.body.items as Array<{ displayName: string; download: { url: string } }>).find(
      (item) => item.displayName === 'older.jpg',
    );
    expect(again?.download.url).not.toBe(firstUrl);
    const still = await fetch(firstUrl);
    expect(still.status).toBe(200);

    const stored = await harness.client.radiologyRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(JSON.stringify(stored)).not.toContain('X-Amz-Signature');
    expect(JSON.stringify(stored)).not.toContain(firstUrl);
  });

  it('uses the patient and recorded-time index', async () => {
    const plan = await explain(
      harness.client,
      `EXPLAIN SELECT id FROM "RadiologyRecord" WHERE "patientId" = $1::uuid ORDER BY "createdAt" DESC`,
      harness.actors.patientA.id,
    );
    expect(plan).toContain('RadiologyRecord_patientId_createdAt_idx');
  });

  it('fails the whole list when RustFS cannot sign', async () => {
    await appRef?.infra.rustfs.stop();
    const response = await list(harness.actors.doctorA.token, harness.actors.patientA.id);
    expect(response.status).toBe(503);
    expect(bodyText(response.body)).toBe(
      'File storage is temporarily unavailable. Please try again shortly.',
    );
    expect(response.body.items).toBeUndefined();
  });

  function list(token: string, patientId: string) {
    return request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${patientId}/radiology-records`)
      .set('Authorization', `Bearer ${token}`);
  }

  function scan(storageKey: string, bytes: Buffer, displayName: string) {
    return {
      patientId: harness.actors.patientA.id,
      storageKey,
      scanType: 'XRAY',
      bodyPart: 'Right knee',
      displayName,
      mimeType: 'image/jpeg',
      sizeBytes: bytes.length,
    };
  }
});

async function explain(client: PrismaClient, sql: string, patientId: string): Promise<string> {
  const rows = await client.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
    return tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(sql, patientId);
  });
  return rows.map((row) => row['QUERY PLAN']).join('\n');
}
