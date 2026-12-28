import { FollowUpNotificationType, FollowUpStatus } from '@prisma/client';

import { FollowUpReminderService } from '../../src/modules/follow-ups/follow-up-reminder.service';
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

describe('follow-up due reminders — SC-012 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let reminders: FollowUpReminderService;
  let dueFollowUpId = '';
  let scheduledFollowUpId = '';
  let cancelledFollowUpId = '';
  let rependedFollowUpId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'reminders');
    reminders = appRef.app.get(FollowUpReminderService);

    dueFollowUpId = await seedFollowUp(540, FollowUpStatus.PENDING, '2026-09-10');
    scheduledFollowUpId = await seedFollowUp(570, FollowUpStatus.SCHEDULED, '2026-09-10');
    cancelledFollowUpId = await seedFollowUp(600, FollowUpStatus.CANCELLED, '2026-09-10');
    rependedFollowUpId = await seedFollowUp(630, FollowUpStatus.PENDING, '2026-09-10');

    await harness.client.followUpNotification.create({
      data: { followUpId: rependedFollowUpId, type: FollowUpNotificationType.DUE_REMINDER },
    });
    await harness.client.followUp.update({
      where: { id: rependedFollowUpId },
      data: { status: FollowUpStatus.SCHEDULED },
    });
    await harness.client.followUp.update({
      where: { id: rependedFollowUpId },
      data: { status: FollowUpStatus.PENDING, linkedAppointmentId: null },
    });
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  async function seedFollowUp(
    minute: number,
    status: FollowUpStatus,
    recommendedDate: string,
  ): Promise<string> {
    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: `Reminder ${minute}`,
    });
    const row = await harness.client.followUp.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        recordId: record.id,
        patientId: harness.actors.patientA.id,
        recommendingDoctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        timeframeDays: 14,
        recommendedDate: new Date(`${recommendedDate}T00:00:00.000Z`),
        reason: 'Reminder test',
        status,
      },
    });
    return row.id;
  }

  const now = new Date('2026-09-03T09:00:00.000Z');

  it('emits exactly one DUE_REMINDER at the lead-time boundary', async () => {
    const before = await reminderCount();
    const emitted = await reminders.emitDueReminders(now);
    expect(emitted).toBe(1);
    expect(await reminderCount()).toBe(before + 1);
    const dueCount = await harness.client.followUpNotification.count({
      where: { followUpId: dueFollowUpId, type: FollowUpNotificationType.DUE_REMINDER },
    });
    expect(dueCount).toBe(1);
  });

  it('emits nothing on a second call with a later clock', async () => {
    const before = await reminderCount();
    const emitted = await reminders.emitDueReminders(new Date('2026-09-04T09:00:00.000Z'));
    expect(emitted).toBe(0);
    expect(await reminderCount()).toBe(before);
  });

  it('does not emit for SCHEDULED or CANCELLED follow-ups', async () => {
    const countFor = async (id: string) =>
      harness.client.followUpNotification.count({
        where: { followUpId: id, type: FollowUpNotificationType.DUE_REMINDER },
      });
    expect(await countFor(scheduledFollowUpId)).toBe(0);
    expect(await countFor(cancelledFollowUpId)).toBe(0);
  });

  it('does not emit further for a re-pended follow-up that already had a reminder', async () => {
    const count = await harness.client.followUpNotification.count({
      where: { followUpId: rependedFollowUpId, type: FollowUpNotificationType.DUE_REMINDER },
    });
    expect(count).toBe(1);
    const emitted = await reminders.emitDueReminders(new Date('2026-09-05T09:00:00.000Z'));
    expect(emitted).toBe(0);
  });

  it('produces exactly one reminder under concurrent emitDueReminders calls', async () => {
    const visit = await seedInProgressVisit(harness, {
      doctor: harness.actors.doctorA,
      patient: harness.actors.patientA,
      minute: 660,
    });
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Concurrent reminder',
    });
    const concurrentId = await harness.client.followUp.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        recordId: record.id,
        patientId: harness.actors.patientA.id,
        recommendingDoctorId: harness.actors.doctorA.id,
        clinicId: harness.actors.clinicId,
        timeframeDays: 14,
        recommendedDate: new Date('2026-09-10T00:00:00.000Z'),
        reason: 'Concurrent',
        status: FollowUpStatus.PENDING,
      },
    }).then((r) => r.id);

    const clock = new Date('2026-09-03T10:00:00.000Z');
    const results = await Promise.all([
      reminders.emitDueReminders(clock),
      reminders.emitDueReminders(clock),
    ]);
    expect(results.reduce((sum, n) => sum + n, 0)).toBe(1);
    const count = await harness.client.followUpNotification.count({
      where: { followUpId: concurrentId, type: FollowUpNotificationType.DUE_REMINDER },
    });
    expect(count).toBe(1);
  });

  async function reminderCount(): Promise<number> {
    return harness.client.followUpNotification.count({
      where: { type: FollowUpNotificationType.DUE_REMINDER },
    });
  }
});
