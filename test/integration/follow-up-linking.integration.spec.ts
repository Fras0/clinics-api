import request from 'supertest';

import {
  bookAppointment,
  createMedicalRecord,
  initClinicalHarness,
  MEDICAL_RECORDS_URL,
  nextVisitSlot,
  seedInProgressVisit,
  setAppointmentStatus,
  type ClinicalHarness,
} from './helpers/clinical-fixture';
import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

describe('follow-up linking — US4 (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let followUpId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'follow-link');
  });

  beforeEach(async () => {
    const visit = await seedInProgressVisit(harness);
    const record = await createMedicalRecord(harness.app, harness.actors.doctorA.token, {
      appointmentId: visit.appointmentId,
      chiefComplaint: 'Link test',
    });
    const flagged = await request(harness.app.getHttpServer())
      .post(`${MEDICAL_RECORDS_URL}/${record.id}/follow-up`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ timeframeDays: 14, reason: 'Return visit' })
      .expect(201);
    followUpId = flagged.body.id as string;
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  async function bookForPatient(doctorId: string): Promise<string> {
    const { startsAt } = nextVisitSlot();
    return bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId,
      clinicId: harness.actors.clinicId,
      startsAt,
    });
  }

  it('receptionist links an appointment and removes it from the pending queue', async () => {
    const appointmentId = await bookForPatient(harness.actors.doctorA.id);

    const linked = await request(harness.app.getHttpServer())
      .post(`/api/v1/follow-ups/${followUpId}/link`)
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({ appointmentId })
      .expect(201);

    expect(linked.body.status).toBe('SCHEDULED');
    expect(linked.body.linkedAppointmentId).toBe(appointmentId);

    const queue = await request(harness.app.getHttpServer())
      .get('/api/v1/follow-ups/pending')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .expect(200);
    expect(queue.body.items.every((item: { id: string }) => item.id !== followUpId)).toBe(true);
  });

  it('allows patient self-link with the recommending doctor', async () => {
    const appointmentId = await bookForPatient(harness.actors.doctorA.id);
    await request(harness.app.getHttpServer())
      .post(`/api/v1/follow-ups/${followUpId}/link`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .send({ appointmentId })
      .expect(201);
  });

  it('forbids patient substitution without a different doctor', async () => {
    const appointmentId = await bookForPatient(harness.actors.doctorB.id);
    const response = await request(harness.app.getHttpServer())
      .post(`/api/v1/follow-ups/${followUpId}/link`)
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .send({ appointmentId });
    expect(response.status).toBe(403);
    expect(response.body.message).toBe(
      'You may only link an appointment with the recommending doctor.',
    );
  });

  it('allows staff substitution with a reason', async () => {
    const appointmentId = await bookForPatient(harness.actors.doctorB.id);
    const linked = await request(harness.app.getHttpServer())
      .post(`/api/v1/follow-ups/${followUpId}/link`)
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({
        appointmentId,
        substitutedDoctorReason: 'Original doctor on leave',
      })
      .expect(201);
    expect(linked.body.status).toBe('SCHEDULED');
  });

  it('rejects linking a non-pending follow-up', async () => {
    const appointmentId = await bookForPatient(harness.actors.doctorA.id);
    await request(harness.app.getHttpServer())
      .post(`/api/v1/follow-ups/${followUpId}/link`)
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({ appointmentId })
      .expect(201);

    const again = await request(harness.app.getHttpServer())
      .post(`/api/v1/follow-ups/${followUpId}/link`)
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({ appointmentId: await bookForPatient(harness.actors.doctorA.id) });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe('This follow-up cannot move to the requested state.');
  });

  it('reverts to PENDING when the linked appointment is cancelled (FR-029)', async () => {
    const appointmentId = await bookForPatient(harness.actors.doctorA.id);
    await request(harness.app.getHttpServer())
      .post(`/api/v1/follow-ups/${followUpId}/link`)
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .send({ appointmentId })
      .expect(201);

    await setAppointmentStatus(
      harness.app,
      harness.actors.doctorA.token,
      appointmentId,
      'CANCELLED',
    );

    const queue = await request(harness.app.getHttpServer())
      .get('/api/v1/follow-ups/pending')
      .set('Authorization', `Bearer ${harness.actors.receptionist.token}`)
      .expect(200);
    const restored = queue.body.items.find((item: { id: string }) => item.id === followUpId);
    expect(restored?.status).toBe('PENDING');
  });
});
