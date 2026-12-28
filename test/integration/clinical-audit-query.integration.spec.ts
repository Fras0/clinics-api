import request from 'supertest';

import { ClinicalAuditRetentionScheduler } from '../../src/modules/audit/clinical-audit-retention.scheduler';
import {
  createMedicalRecord,
  initClinicalHarness,
  seedInProgressVisit,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import {
  DEFAULT_TENANT_ID,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

const LIST_URL = '/api/v1/admin/clinical-access-audits';

describe('clinical access audit listing and retention (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    harness = await initClinicalHarness(appRef, 'audit-query');
    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });
    await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Audit listing visit',
    });
    await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientA.id}/medical-history`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .expect(200);
    await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientB.id}/medical-history`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(404);
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('lets an administrator page granted and refused rows newest first and filter them', async () => {
    const listed = await request(harness.app.getHttpServer())
      .get(LIST_URL)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .expect(200);
    expect(listed.body.page).toBe(1);
    expect(listed.body.pageSize).toBe(20);
    expect(listed.body.total).toBeGreaterThanOrEqual(2);
    expect(listed.body.items.length).toBeGreaterThanOrEqual(2);
    const occurred = listed.body.items.map((item: { occurredAt: string }) => item.occurredAt);
    const sorted = [...occurred].sort().reverse();
    expect(occurred).toEqual(sorted);
    expect(JSON.stringify(listed.body)).not.toContain('Audit listing visit');
    expect(listed.body.items[0].note).toBeUndefined();

    const granted = await request(harness.app.getHttpServer())
      .get(LIST_URL)
      .query({
        patientId: harness.actors.patientA.id,
        requesterId: harness.actors.doctorA.id,
        resource: 'MEDICAL_HISTORY',
        outcome: 'GRANTED',
      })
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .expect(200);
    expect(granted.body.items.every((item: { outcome: string }) => item.outcome === 'GRANTED')).toBe(
      true,
    );

    await request(harness.app.getHttpServer())
      .get(LIST_URL)
      .query({ pageSize: 101 })
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .expect(400);
  });

  it('forbids doctor, receptionist, and patient callers', async () => {
    for (const token of [
      harness.actors.doctorA.token,
      harness.actors.receptionist.token,
      harness.actors.patientA.token,
    ]) {
      const denied = await request(harness.app.getHttpServer())
        .get(LIST_URL)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(denied.body.error).toBe('FORBIDDEN');
    }
  });

  it('does not insert a clinical-access audit row for listing success or refusal', async () => {
    const before = await harness.client.clinicalAccessAudit.count();
    await request(harness.app.getHttpServer())
      .get(LIST_URL)
      .set('Authorization', `Bearer ${harness.actors.admin.token}`)
      .expect(200);
    await request(harness.app.getHttpServer())
      .get(LIST_URL)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .expect(403);
    expect(await harness.client.clinicalAccessAudit.count()).toBe(before);
  });

  it('deletes only rows older than the configured retention years', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const old = await harness.client.clinicalAccessAudit.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        requesterId: harness.actors.doctorA.id,
        requesterRole: 'DOCTOR',
        subjectPatientId: harness.actors.patientA.id,
        resource: 'MEDICAL_HISTORY',
        outcome: 'GRANTED',
        occurredAt: new Date('2010-01-01T00:00:00.000Z'),
      },
    });
    const recent = await harness.client.clinicalAccessAudit.findFirst({
      where: { occurredAt: { gt: new Date('2020-01-01T00:00:00.000Z') } },
      orderBy: { occurredAt: 'desc' },
    });
    const scheduler = appRef.app.get(ClinicalAuditRetentionScheduler);
    await scheduler.runRetention(new Date());
    expect(await harness.client.clinicalAccessAudit.findUnique({ where: { id: old.id } })).toBeNull();
    expect(
      recent === null
        ? null
        : await harness.client.clinicalAccessAudit.findUnique({ where: { id: recent.id } }),
    ).not.toBeNull();
  });
});
