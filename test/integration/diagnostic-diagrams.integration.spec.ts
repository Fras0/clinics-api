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
import { bodyText } from './helpers/direct-upload';
import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const RECORDED = '2026-11-14T08:00:00.000Z';

describe('diagnostic diagrams (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;
  let unrelatedToken = '';
  let doctorBAppointmentId = '';

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'diagrams');
    const unrelated = await provisionUser(
      harness.app,
      harness.tokens,
      'DOCTOR',
      'diagrams-doctor-c@example.com',
    );
    unrelatedToken = unrelated.token;
    await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorA.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 690),
    });
    doctorBAppointmentId = await bookAppointment(harness.app, harness.actors.patientA.token, {
      doctorId: harness.actors.doctorB.id,
      clinicId: harness.actors.clinicId,
      startsAt: slotAt(upcomingMonday(0), 720),
    });
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('stores one valid chart of each kind and reads points oldest-first', async () => {
    const line = await create(harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      testName: 'Fasting glucose',
      category: 'LINE_CHART',
      unit: 'mmol/L',
      recordedAt: RECORDED,
      referenceBand: { lower: 3.9, upper: 5.6 },
      points: [
        { measuredAt: '2026-11-14T08:00:00.000Z', value: 6.1 },
        { measuredAt: '2026-11-01T08:00:00.000Z', value: 5.4 },
      ],
    });
    expect(line.status).toBe(201);
    expect(line.body.points.map((point: { measuredAt: string; value: number }) => point.value)).toEqual([
      5.4, 6.1,
    ]);
    expect(typeof line.body.points[0].value).toBe('number');
    expect(line.body.referenceBand).toEqual({ lower: 3.9, upper: 5.6 });
    expect(line.body.recordedAt).toBe(RECORDED);

    const bar = await create(harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      testName: 'Lipid panel',
      category: 'BAR_CHART',
      unit: '   ',
      recordedAt: '2026-11-10T08:00:00.000Z',
      items: [
        { label: 'HDL', value: 52 },
        { label: 'LDL', value: 128, referenceBand: { lower: 0, upper: 100 } },
      ],
    });
    expect(bar.status).toBe(201);
    expect(bar.body.unit).toBeUndefined();
    expect(bar.body.referenceBand).toBeUndefined();
    expect(bar.body.items.map((item: { label: string }) => item.label)).toEqual(['HDL', 'LDL']);
    expect(bar.body.items[0].referenceBand).toBeUndefined();
    expect(bar.body.items[1].referenceBand).toEqual({ lower: 0, upper: 100 });
    expect(typeof bar.body.items[1].value).toBe('number');

    const radar = await create(harness.actors.doctorB.token, {
      patientId: harness.actors.patientA.id,
      testName: 'Balance',
      category: 'RADAR_CHART',
      recordedAt: '2026-11-12T08:00:00.000Z',
      items: [
        { label: 'A', value: 1 },
        { label: 'B', value: 2 },
        { label: 'C', value: 3 },
      ],
    });
    expect(radar.status).toBe(201);
    expect(radar.body.items).toHaveLength(3);
    expect(radar.body.unit).toBeUndefined();
    await setAppointmentStatus(
      harness.app,
      harness.actors.doctorB.token,
      doctorBAppointmentId,
      'CANCELLED',
    );
  });

  it('rejects a series band on a bar chart and every invalid dataset without storing a row', async () => {
    const before = await harness.client.diagnosticDiagram.count();
    const band = await create(harness.actors.doctorA.token, {
      patientId: harness.actors.patientA.id,
      testName: 'Lipid panel',
      category: 'BAR_CHART',
      recordedAt: RECORDED,
      referenceBand: { lower: 0, upper: 10 },
      items: [{ label: 'LDL', value: 1 }],
    });
    expect(band.status).toBe(400);
    expect(bodyText(band.body)).toContain('A reference band is only allowed on a line chart.');

    const invalidBodies = [
      lineBody({ recordedAt: '2027-01-01T00:00:00.000Z' }),
      lineBody({
        points: [{ measuredAt: '2026-11-14T09:00:00.000Z', value: 5 }],
      }),
      lineBody({
        points: [
          { measuredAt: '2026-11-01T08:00:00.000Z', value: 5 },
          { measuredAt: '2026-11-01T08:00:00.000Z', value: 6 },
        ],
      }),
      {
        patientId: harness.actors.patientA.id,
        testName: 'Lipid panel',
        category: 'BAR_CHART',
        recordedAt: RECORDED,
        items: [
          { label: 'LDL', value: 1 },
          { label: 'LDL', value: 2 },
        ],
      },
      lineBody({ points: [] }),
      {
        patientId: harness.actors.patientA.id,
        testName: 'Lipid panel',
        category: 'BAR_CHART',
        recordedAt: RECORDED,
        items: [],
      },
      {
        patientId: harness.actors.patientA.id,
        testName: 'Balance',
        category: 'RADAR_CHART',
        recordedAt: RECORDED,
        items: [
          { label: 'A', value: 1 },
          { label: 'B', value: 2 },
        ],
      },
      lineBody({ referenceBand: { lower: 8, upper: 3 } }),
      lineBody({ unit: 'u'.repeat(41) }),
      lineBody({ recordedAt: '2026-11-14T08:00:00' }),
      lineBody({
        recordedAt: '2026-11-14T08:00:00.000Z',
        points: Array.from({ length: 501 }, (_, index) => ({
          measuredAt: new Date(Date.UTC(2020, 0, 1, 0, index)).toISOString(),
          value: index,
        })),
      }),
    ];
    for (const body of invalidBodies) {
      const response = await create(harness.actors.doctorA.token, body);
      expect(response.status).toBe(400);
    }
    expect(await harness.client.diagnosticDiagram.count()).toBe(before);
  });

  it('refuses a patient or receptionist create and a non-patient id', async () => {
    const before = await harness.client.diagnosticDiagram.count();
    for (const token of [harness.actors.patientA.token, harness.actors.receptionist.token]) {
      const response = await create(token, lineBody());
      expect(response.status).toBe(403);
    }
    const missing = await create(harness.actors.doctorA.token, {
      ...lineBody(),
      patientId: harness.actors.doctorA.id,
    });
    expect(missing.status).toBe(404);
    expect(bodyText(missing.body)).toBe('Diagnostic diagram not found.');
    expect(await harness.client.diagnosticDiagram.count()).toBe(before);
  });

  it('filters by kind, orders newest recordedAt first, and applies the radiology read rules', async () => {
    const started = Date.now();
    const all = await list(harness.actors.patientA.token, harness.actors.patientA.id);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(3);
    expect(all.body.items.map((item: { recordedAt: string }) => item.recordedAt)).toEqual([
      RECORDED,
      '2026-11-12T08:00:00.000Z',
      '2026-11-10T08:00:00.000Z',
    ]);
    const lines = await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientA.id}/diagnostic-diagrams`)
      .query({ category: 'LINE_CHART' })
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(200);
    expect(lines.body.total).toBe(1);
    expect(lines.body.items[0].category).toBe('LINE_CHART');
    expect(lines.body.items[0].points[0].measuredAt < lines.body.items[0].points[1].measuredAt).toBe(true);

    const treating = await list(harness.actors.doctorA.token, harness.actors.patientA.id);
    expect(treating.body.total).toBe(3);
    const authorOnly = await list(harness.actors.doctorB.token, harness.actors.patientA.id);
    expect(authorOnly.body.total).toBe(1);
    expect(authorOnly.body.items[0].category).toBe('RADAR_CHART');
    const none = await list(unrelatedToken, harness.actors.patientA.id);
    expect(none.status).toBe(404);
    const admin = await list(harness.actors.admin.token, harness.actors.patientA.id);
    expect(admin.body.total).toBe(3);
    const receptionist = await list(harness.actors.receptionist.token, harness.actors.patientA.id);
    expect(receptionist.status).toBe(403);
    const otherPatient = await list(harness.actors.patientB.token, harness.actors.patientA.id);
    expect(otherPatient.status).toBe(404);
    const empty = await list(harness.actors.patientB.token, harness.actors.patientB.id);
    expect(empty.status).toBe(200);
    expect(empty.body.total).toBe(0);
    expect(empty.body.items).toEqual([]);

    const tooBig = await request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${harness.actors.patientA.id}/diagnostic-diagrams`)
      .query({ pageSize: 101 })
      .set('Authorization', `Bearer ${harness.actors.patientA.token}`)
      .expect(400);
    expect(bodyText(tooBig.body)).toContain('Page size must not exceed 100');
  });

  it('leaves the row unchanged when PATCH or DELETE is attempted', async () => {
    const row = await harness.client.diagnosticDiagram.findFirstOrThrow({
      where: { patientId: harness.actors.patientA.id, category: 'LINE_CHART' },
    });
    await request(harness.app.getHttpServer())
      .patch(`/api/v1/diagnostic-diagrams/${row.id}`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .send({ testName: 'changed' })
      .expect(404);
    await request(harness.app.getHttpServer())
      .delete(`/api/v1/diagnostic-diagrams/${row.id}`)
      .set('Authorization', `Bearer ${harness.actors.doctorA.token}`)
      .expect(404);
    const again = await harness.client.diagnosticDiagram.findUniqueOrThrow({ where: { id: row.id } });
    expect(again.testName).toBe(row.testName);
    expect(again.recordedAt.toISOString()).toBe(row.recordedAt.toISOString());
  });

  it('uses the patient, category, and recorded-time index', async () => {
    const plan = await explain(
      harness.client,
      `EXPLAIN SELECT id FROM "DiagnosticDiagram" WHERE "patientId" = $1::uuid AND "category" = 'LINE_CHART' ORDER BY "recordedAt" DESC`,
      harness.actors.patientA.id,
    );
    expect(plan).toContain('DiagnosticDiagram_patientId_category_recordedAt_idx');
  });

  function create(token: string, body: Record<string, unknown>) {
    return request(harness.app.getHttpServer())
      .post('/api/v1/diagnostic-diagrams')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function list(token: string, patientId: string) {
    return request(harness.app.getHttpServer())
      .get(`/api/v1/patients/${patientId}/diagnostic-diagrams`)
      .set('Authorization', `Bearer ${token}`);
  }

  function lineBody(overrides: Record<string, unknown> = {}) {
    return {
      patientId: harness.actors.patientA.id,
      testName: 'Fasting glucose',
      category: 'LINE_CHART',
      recordedAt: RECORDED,
      points: [
        { measuredAt: '2026-11-01T08:00:00.000Z', value: 5.4 },
        { measuredAt: '2026-11-14T08:00:00.000Z', value: 6.1 },
      ],
      ...overrides,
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
