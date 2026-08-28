import request from 'supertest';

import { PrismaService } from '../../src/modules/prisma/prisma.service';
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

describe('clinical audit failure — fail-closed (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let recordId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'audit-fail');

    const visit = await seedInProgressVisit(harness);
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Audit failure test',
    });
    recordId = record.id;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('returns 503 clinicalAudit.unavailable when the audit write fails', async () => {
    const prisma = appRef!.app.get(PrismaService);
    jest.spyOn(prisma.clinicalAccessAudit, 'create').mockRejectedValueOnce(new Error('audit store down'));

    const response = await request(harness.app.getHttpServer())
      .get(`${MEDICAL_RECORDS_URL}/${recordId}`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`);

    expect(response.status).toBe(503);
    expect(response.body.error).toBe('SERVICE_UNAVAILABLE');
    expect(response.body.message).toBe(
      'Clinical access auditing is temporarily unavailable. Please try again shortly.',
    );
  });
});
