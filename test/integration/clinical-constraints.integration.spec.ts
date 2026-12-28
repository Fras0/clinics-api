import { FollowUpNotificationType, FollowUpStatus } from '@prisma/client';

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
  seedInProgressVisit,
  type ClinicalHarness,
} from './helpers/clinical-fixture';

describe('clinical database constraints (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let recordId = '';
  let appointmentId = '';
  let followUpId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'constraints');

    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });
    appointmentId = visit.appointmentId;
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId,
      chiefComplaint: 'Constraint test',
    });
    recordId = record.id;

    const followUp = await harness.client.followUp.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        recordId,
        patientId: harness.actors.patientA.id,
        recommendingDoctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        timeframeDays: 14,
        recommendedDate: new Date('2026-09-28T00:00:00.000Z'),
        reason: 'Constraint follow-up',
        status: FollowUpStatus.PENDING,
      },
    });
    followUpId = followUp.id;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('rejects a direct UPDATE setting pulseBpm out of range', async () => {
    await expect(
      harness.client.medicalRecord.update({
        where: { id: recordId },
        data: { pulseBpm: 900 },
      }),
    ).rejects.toMatchObject({ code: 'P2039' });
  });

  it('rejects a direct duplicate MedicalRecord insert on the same appointmentId', async () => {
    await expect(
      harness.client.medicalRecord.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          appointmentId,
          patientId: harness.actors.patientA.id,
          doctorId: harness.actors.doctorA.id,
          clinicId: harness.actors.clinicId,
          chiefComplaint: 'Duplicate',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a direct duplicate DUE_REMINDER notification', async () => {
    await harness.client.followUpNotification.create({
      data: { followUpId, type: FollowUpNotificationType.DUE_REMINDER },
    });

    await expect(
      harness.client.followUpNotification.create({
        data: { followUpId, type: FollowUpNotificationType.DUE_REMINDER },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a direct second PENDING FollowUp for the same record', async () => {
    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 570,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Second record',
    });

    await harness.client.followUp.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        recordId: record.id,
        patientId: harness.actors.patientA.id,
        recommendingDoctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        timeframeDays: 7,
        recommendedDate: new Date('2026-09-21T00:00:00.000Z'),
        reason: 'First pending',
        status: FollowUpStatus.PENDING,
      },
    });

    await expect(
      harness.client.followUp.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          recordId: record.id,
          patientId: harness.actors.patientA.id,
          recommendingDoctorId: harness.actors.doctorA.id,
          clinicId: harness.actors.clinicId,
          timeframeDays: 14,
          recommendedDate: new Date('2026-09-28T00:00:00.000Z'),
          reason: 'Second pending',
          status: FollowUpStatus.PENDING,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});
