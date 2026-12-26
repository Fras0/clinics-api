import request from 'supertest';

import {
  bookAppointment,
  initClinicalHarness,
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

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const TEXT = Buffer.from('this-is-not-a-jpeg');

describe('storage magic bytes (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    harness = await initClinicalHarness(appRef, 'magic');
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 540),
    });
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  async function upload(bytes: Buffer, displayName: string) {
    const issued = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/upload-permissions')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        category: 'RADIOLOGY',
        mimeType: 'image/jpeg',
        sizeBytes: bytes.length,
        displayName,
      })
      .expect(201);
    const put = await putSigned(
      issued.body.uploadUrl as string,
      issued.body.headers as Record<string, string>,
      bytes,
    );
    expect(put.ok).toBe(true);
    return issued.body.storageKey as string;
  }

  it('confirms JPEG bytes declared as image/jpeg', async () => {
    const storageKey = await upload(JPEG, 'real.jpg');
    await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey })
      .expect(200);
  });

  it('rejects text bytes declared as image/jpeg with storage.upload_mismatch', async () => {
    const storageKey = await upload(TEXT, 'fake.jpg');
    const denied = await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey })
      .expect(409);
    expect(denied.body.error).toBe('CONFLICT');
  });

  it('refuses radiology attach of a mismatched file and stores no record', async () => {
    const storageKey = await upload(TEXT, 'attach-fake.jpg');
    const before = await harness.client.radiologyRecord.count();
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        storageKey,
        scanType: 'XRAY',
        bodyPart: 'Knee',
        displayName: 'attach-fake.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: TEXT.length,
      })
      .expect(409);
    expect(await harness.client.radiologyRecord.count()).toBe(before);
  });

  it('attaches a file whose type, size, and leading bytes match', async () => {
    const storageKey = await upload(JPEG, 'attach-real.jpg');
    await request(harness.app.getHttpServer())
      .post('/api/v1/storage/files/confirm')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ storageKey })
      .expect(200);
    await request(harness.app.getHttpServer())
      .post('/api/v1/radiology-records')
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({
        patientId: harness.actors.patientA.id,
        storageKey,
        scanType: 'XRAY',
        bodyPart: 'Knee',
        displayName: 'attach-real.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: JPEG.length,
      })
      .expect(201);
  });
});
