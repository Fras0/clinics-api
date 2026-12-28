import { FollowUpNotificationType, FollowUpStatus } from '@prisma/client';

import { ClinicalAuditRetentionScheduler } from '../../src/modules/audit/clinical-audit-retention.scheduler';
import { FollowUpReminderScheduler } from '../../src/modules/follow-ups/follow-up-reminder.scheduler';
import { DistributedLockService } from '../../src/modules/redis/distributed-lock.service';
import {
  DEFAULT_TENANT_ID,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import {
  createMedicalRecord,
  initClinicalHarness,
  seedInProgressVisit,
  type ClinicalHarness,
} from './helpers/clinical-fixture';

describe('background job locks (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let dueFollowUpId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    harness = await initClinicalHarness(appRef, 'job-locks');
    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 540,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Job lock visit',
    });
    const followUp = await harness.client.followUp.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        recordId: record.id,
        patientId: harness.actors.patientA.id,
        recommendingDoctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        timeframeDays: 14,
        recommendedDate: new Date('2026-09-10T00:00:00.000Z'),
        reason: 'Job lock reminder',
        status: FollowUpStatus.PENDING,
      },
    });
    dueFollowUpId = followUp.id;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('creates one due-reminder row when two scans overlap', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const scheduler = appRef.app.get(FollowUpReminderScheduler);
    await Promise.all([scheduler.scanDueReminders(), scheduler.scanDueReminders()]);
    const rows = await harness.client.followUpNotification.findMany({
      where: { followUpId: dueFollowUpId, type: FollowUpNotificationType.DUE_REMINDER },
    });
    expect(rows).toHaveLength(1);
  });

  it('skips when the reminder or retention lock is held', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 570,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Held lock visit',
    });
    const heldFollowUp = await harness.client.followUp.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        recordId: record.id,
        patientId: harness.actors.patientA.id,
        recommendingDoctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        timeframeDays: 14,
        recommendedDate: new Date('2026-09-10T00:00:00.000Z'),
        reason: 'Held lock reminder',
        status: FollowUpStatus.PENDING,
      },
    });

    const locks = appRef.app.get(DistributedLockService);
    const reminderLock = await locks.acquire('job:follow-up-reminders', { ttlMs: 240_000 });
    const retentionLock = await locks.acquire('job:clinical-audit-retention', { ttlMs: 600_000 });
    expect(reminderLock.acquired).toBe(true);
    expect(retentionLock.acquired).toBe(true);

    const reminders = appRef.app.get(FollowUpReminderScheduler);
    const retention = appRef.app.get(ClinicalAuditRetentionScheduler);
    await reminders.scanDueReminders();
    await retention.scheduledRetention();

    const skipped = await harness.client.followUpNotification.count({
      where: { followUpId: heldFollowUp.id, type: FollowUpNotificationType.DUE_REMINDER },
    });
    expect(skipped).toBe(0);

    if (reminderLock.holderToken !== undefined) {
      await locks.release('job:follow-up-reminders', reminderLock.holderToken);
    }
    if (retentionLock.holderToken !== undefined) {
      await locks.release('job:clinical-audit-retention', retentionLock.holderToken);
    }
  });
});
