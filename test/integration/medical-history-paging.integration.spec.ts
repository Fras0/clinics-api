import request from 'supertest';

import {
  DEFAULT_TENANT_ID,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';
import {
  createMedicalRecord,
  initClinicalHarness,
  slotAt,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import { upcomingMonday } from './helpers/horizon-dates';

const HISTORY_URL = (patientId: string) => `/api/v1/patients/${patientId}/medical-history`;

describe('medical history paging — US2 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'history-page');

    for (let i = 0; i < 25; i += 1) {
      const date = i < 12 ? upcomingMonday(0) : upcomingMonday(1);
      const minute = 540 + (i % 12) * 30;
      const startsAt = slotAt(date, minute);
      const row = await harness.client.appointment.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          patientId: harness.actors.patientA.id,
          doctorId: harness.actors.doctorA.id,
          clinicId: harness.actors.clinicId,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 30 * 60_000),
          status: 'COMPLETED',
          bookedById: harness.actors.patientA.id,
        },
      });
      const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
        appointmentId: row.id,
        chiefComplaint: `Visit ${i}`,
      });
      await harness.client.medicalRecord.update({
        where: { id: record.id },
        data: { createdAt: new Date(Date.now() - i * 60_000) },
      });
    }
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('defaults to page size 20, most-recent-first, with correct total', async () => {
    const page1 = await request(harness.app.getHttpServer())
      .get(HISTORY_URL(harness.actors.patientA.id))
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);

    expect(page1.body.pageSize).toBe(20);
    expect(page1.body.total).toBe(25);
    expect(page1.body.items).toHaveLength(20);
    expect(page1.body.items[0].chiefComplaint).toBe('Visit 0');
    expect(page1.body.items[19].chiefComplaint).toBe('Visit 19');
  });

  it('rejects pageSize=101 rather than clamping', async () => {
    const response = await request(harness.app.getHttpServer())
      .get(HISTORY_URL(harness.actors.patientA.id))
      .query({ pageSize: 101 })
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`);
    expect(response.status).toBe(400);
  });

  it('returns 200 with total 0 for a patient with no records', async () => {
    const emptyPatient = await harness.client.user.findFirst({
      where: { role: 'PATIENT', email: 'history-page-patient-b@example.com' },
    });
    expect(emptyPatient).not.toBeNull();

    const response = await request(harness.app.getHttpServer())
      .get(HISTORY_URL(emptyPatient!.id))
      .set('Authorization', `Bearer ${harness.actors.patientB.token}`)
      .expect(200);

    expect(response.body.total).toBe(0);
    expect(response.body.items).toHaveLength(0);
  });
});
