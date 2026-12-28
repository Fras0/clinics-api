import { DiagramCategory, ScanType } from '@prisma/client';

import {
  DEFAULT_TENANT_ID,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';
import { initClinicalHarness, type ClinicalHarness } from './helpers/clinical-fixture';

describe('radiology and diagram database constraints (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let harness: ClinicalHarness;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    harness = await initClinicalHarness(appRef, 'rad-constraints');
  });

  afterAll(async () => {
    await harness.client.$disconnect();
    await destroyIntegrationApp(appRef);
  });

  it('rejects a non-positive size, a disallowed MIME, a blank body part, and an empty display name', async () => {
    const base = validRecord();
    await expect(
      harness.client.radiologyRecord.create({ data: { ...base, fileSizeBytes: 0 } }),
    ).rejects.toMatchObject({ code: 'P2039' });
    await expect(
      harness.client.radiologyRecord.create({ data: { ...base, mimeType: 'text/plain' } }),
    ).rejects.toMatchObject({ code: 'P2039' });
    await expect(
      harness.client.radiologyRecord.create({ data: { ...base, bodyPart: '   ' } }),
    ).rejects.toMatchObject({ code: 'P2039' });
    await expect(
      harness.client.radiologyRecord.create({ data: { ...base, displayName: '' } }),
    ).rejects.toMatchObject({ code: 'P2039' });
  });

  it('rejects a duplicate storage key', async () => {
    const data = validRecord();
    await harness.client.radiologyRecord.create({ data });
    await expect(harness.client.radiologyRecord.create({ data })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('rejects a half-set band, an inverted band, and a series band on a non-line chart', async () => {
    const base = validDiagram(DiagramCategory.LINE_CHART);
    await expect(
      harness.client.diagnosticDiagram.create({
        data: { ...base, referenceLower: 1, referenceUpper: null },
      }),
    ).rejects.toMatchObject({ code: 'P2039' });
    await expect(
      harness.client.diagnosticDiagram.create({
        data: { ...base, referenceLower: 8, referenceUpper: 3 },
      }),
    ).rejects.toMatchObject({ code: 'P2039' });
    await expect(
      harness.client.diagnosticDiagram.create({
        data: {
          ...validDiagram(DiagramCategory.BAR_CHART),
          referenceLower: 0,
          referenceUpper: 10,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2039' });
  });

  it('rejects an inverted or half-set ChartItem band', async () => {
    const diagram = await harness.client.diagnosticDiagram.create({
      data: validDiagram(DiagramCategory.BAR_CHART),
    });
    await expect(
      harness.client.chartItem.create({
        data: {
          diagramId: diagram.id,
          label: 'LDL',
          value: 1,
          referenceLower: 5,
          referenceUpper: 1,
          sortOrder: 0,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2039' });
    await expect(
      harness.client.chartItem.create({
        data: {
          diagramId: diagram.id,
          label: 'HDL',
          value: 1,
          referenceLower: 1,
          referenceUpper: null,
          sortOrder: 1,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2039' });
  });

  it('rejects two line points at the same instant and two items that share a label or sort order', async () => {
    const line = await harness.client.diagnosticDiagram.create({
      data: validDiagram(DiagramCategory.LINE_CHART),
    });
    const measuredAt = new Date('2026-11-01T08:00:00.000Z');
    await harness.client.lineChartPoint.create({
      data: { diagramId: line.id, measuredAt, value: 5 },
    });
    await expect(
      harness.client.lineChartPoint.create({
        data: { diagramId: line.id, measuredAt, value: 6 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const bar = await harness.client.diagnosticDiagram.create({
      data: validDiagram(DiagramCategory.BAR_CHART),
    });
    await harness.client.chartItem.create({
      data: { diagramId: bar.id, label: 'LDL', value: 1, sortOrder: 0 },
    });
    await expect(
      harness.client.chartItem.create({
        data: { diagramId: bar.id, label: 'LDL', value: 2, sortOrder: 1 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      harness.client.chartItem.create({
        data: { diagramId: bar.id, label: 'HDL', value: 2, sortOrder: 0 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  function validRecord() {
    return {
      tenantId: DEFAULT_TENANT_ID,
      patientId: harness.actors.patientA.id,
      authorId: harness.actors.doctorA.id,
      scanType: ScanType.XRAY,
      bodyPart: 'Right knee',
      displayName: 'knee.jpg',
      mimeType: 'image/jpeg',
      fileSizeBytes: 128,
      storageKey: `${DEFAULT_TENANT_ID}/radiology/${harness.actors.patientA.id}/${crypto.randomUUID()}.jpg`,
      status: 'AVAILABLE' as const,
    };
  }

  function validDiagram(category: DiagramCategory) {
    return {
      tenantId: DEFAULT_TENANT_ID,
      patientId: harness.actors.patientA.id,
      authorId: harness.actors.doctorA.id,
      testName: `Constraint ${category}`,
      category,
      recordedAt: new Date('2026-11-14T08:00:00.000Z'),
    };
  }
});
