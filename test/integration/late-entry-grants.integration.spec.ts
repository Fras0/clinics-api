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

describe('late entry grants — US1 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'late');
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  async function seedPastVisit(minute: number): Promise<string> {
    const startsAt = slotAt('2026-08-03', minute);
    const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
    const row = await harness.client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId: harness.actors.patientA.id,
        doctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        startsAt,
        endsAt,
        status: 'COMPLETED',
        bookedById: harness.actors.patientA.id,
      },
    });
    return row.id;
  }

  it('issues an admin grant, consumes it on record creation marking lateEntry true', async () => {
    const appointmentId = await seedPastVisit(540);

    const grant = await request(harness.app.getHttpServer())
      .post(`/api/v1/appointments/${appointmentId}/late-entry-grant`)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .send({ reason: 'Doctor was unavailable' })
      .expect(201);

    expect(grant.body.appointmentId).toBe(appointmentId);

    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId,
      chiefComplaint: 'Late entry record',
    });
    expect(record.lateEntry).toBe(true);

    const consumed = await harness.client.medicalRecordLateEntryGrant.findUnique({
      where: { appointmentId },
    });
    expect(consumed?.consumedAt).not.toBeNull();
  });

  it('rejects duplicate grant and not-required inside the deadline', async () => {
    const recentStart = new Date(Date.now() - 60 * 60_000);
    const recentEnd = new Date(recentStart.getTime() + 30 * 60_000);
    const recentId = await harness.client.appointment.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        patientId: harness.actors.patientA.id,
        doctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        startsAt: recentStart,
        endsAt: recentEnd,
        status: 'IN_PROGRESS',
        bookedById: harness.actors.patientA.id,
      },
    }).then((r) => r.id);

    const notRequired = await request(harness.app.getHttpServer())
      .post(`/api/v1/appointments/${recentId}/late-entry-grant`)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .send({ reason: 'Unnecessary' });
    expect(notRequired.status).toBe(400);
    expect(notRequired.body.message).toBe(
      'A late-entry authorization is not required while still within the creation deadline.',
    );

    const pastId = await seedPastVisit(600);
    await request(harness.app.getHttpServer())
      .post(`/api/v1/appointments/${pastId}/late-entry-grant`)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .send({ reason: 'First grant' })
      .expect(201);

    const duplicate = await request(harness.app.getHttpServer())
      .post(`/api/v1/appointments/${pastId}/late-entry-grant`)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .send({ reason: 'Second grant' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe(
      'A late-entry authorization already exists for this visit.',
    );
  });
});
