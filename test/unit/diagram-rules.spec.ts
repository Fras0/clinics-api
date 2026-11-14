import { assertDiagram, normalizeUnit } from '../../src/modules/diagnostic-diagrams/diagram-rules';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const PATIENT = '6f1e7c2a-1b2c-4d3e-8f90-a1b2c3d4e5f6';

function line(overrides: Record<string, unknown> = {}) {
  return {
    patientId: PATIENT,
    testName: 'Fasting glucose',
    category: 'LINE_CHART' as const,
    unit: 'mmol/L',
    recordedAt: '2026-11-14T08:00:00.000Z',
    points: [
      { measuredAt: '2026-11-01T08:00:00.000Z', value: 5.4 },
      { measuredAt: '2026-11-14T08:00:00.000Z', value: 6.1 },
    ],
    ...overrides,
  };
}

describe('diagram-rules', () => {
  it('allows a point at the same instant as recordedAt and a missing band', () => {
    expect(() => assertDiagram(line(), NOW)).not.toThrow();
    expect(() =>
      assertDiagram(
        line({
          recordedAt: '2026-11-14T08:00:00.000Z',
          points: [{ measuredAt: '2026-11-14T08:00:00.000Z', value: 5 }],
        }),
        NOW,
      ),
    ).not.toThrow();
  });

  it('normalizes a blank unit to null and rejects a unit longer than 40 characters', () => {
    expect(normalizeUnit('  ')).toBeNull();
    expect(normalizeUnit(undefined)).toBeNull();
    expect(normalizeUnit(' mmol/L ')).toBe('mmol/L');
    expect(() => assertDiagram(line({ unit: 'u'.repeat(41) }), NOW)).toThrow();
  });

  it('rejects a future recordedAt', () => {
    expect(() => assertDiagram(line({ recordedAt: '2026-11-14T12:00:01.000Z' }), NOW)).toThrow();
  });

  it('rejects a line point later than recordedAt', () => {
    expect(() =>
      assertDiagram(
        line({
          points: [{ measuredAt: '2026-11-14T09:00:00.000Z', value: 5 }],
        }),
        NOW,
      ),
    ).toThrow();
  });

  it('rejects a duplicate instant', () => {
    expect(() =>
      assertDiagram(
        line({
          points: [
            { measuredAt: '2026-11-01T08:00:00.000Z', value: 5 },
            { measuredAt: '2026-11-01T08:00:00.000Z', value: 6 },
          ],
        }),
        NOW,
      ),
    ).toThrow();
  });

  it('rejects a duplicate label', () => {
    expect(() =>
      assertDiagram(
        {
          patientId: PATIENT,
          testName: 'Lipid panel',
          category: 'BAR_CHART',
          recordedAt: '2026-11-14T08:00:00.000Z',
          items: [
            { label: 'LDL', value: 1 },
            { label: 'LDL', value: 2 },
          ],
        },
        NOW,
      ),
    ).toThrow();
  });

  it('rejects an empty line or bar series', () => {
    expect(() => assertDiagram(line({ points: [] }), NOW)).toThrow();
    expect(() =>
      assertDiagram(
        {
          patientId: PATIENT,
          testName: 'Lipid panel',
          category: 'BAR_CHART',
          recordedAt: '2026-11-14T08:00:00.000Z',
          items: [],
        },
        NOW,
      ),
    ).toThrow();
  });

  it('rejects a radar chart with fewer than three axes', () => {
    expect(() =>
      assertDiagram(
        {
          patientId: PATIENT,
          testName: 'Balance',
          category: 'RADAR_CHART',
          recordedAt: '2026-11-14T08:00:00.000Z',
          items: [
            { label: 'A', value: 1 },
            { label: 'B', value: 2 },
          ],
        },
        NOW,
      ),
    ).toThrow();
  });

  it('rejects an inverted reference band', () => {
    expect(() =>
      assertDiagram(line({ referenceBand: { lower: 8, upper: 3 } }), NOW),
    ).toThrow();
  });

  it('rejects more than 500 points', () => {
    const points = Array.from({ length: 501 }, (_, index) => ({
      measuredAt: new Date(Date.UTC(2020, 0, 1, 0, index)).toISOString(),
      value: index,
    }));
    expect(() =>
      assertDiagram(line({ recordedAt: '2026-11-14T08:00:00.000Z', points }), NOW),
    ).toThrow();
  });

  it('rejects a bare datetime with no Z or numeric offset', () => {
    expect(() => assertDiagram(line({ recordedAt: '2026-11-14T08:00:00' }), NOW)).toThrow();
    expect(() =>
      assertDiagram(
        line({
          points: [{ measuredAt: '2026-11-01T08:00:00', value: 5 }],
        }),
        NOW,
      ),
    ).toThrow();
  });

  it('rejects a series-level band on a bar chart', () => {
    expect(() =>
      assertDiagram(
        {
          patientId: PATIENT,
          testName: 'Lipid panel',
          category: 'BAR_CHART',
          recordedAt: '2026-11-14T08:00:00.000Z',
          referenceBand: { lower: 0, upper: 10 },
          items: [{ label: 'LDL', value: 1 }],
        },
        NOW,
      ),
    ).toThrow();
  });
});
