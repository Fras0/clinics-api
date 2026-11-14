export const MAX_CHART_POINTS = 500;

const OFFSET_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_UNIT_LENGTH = 40;

export type DiagramRuleCode = 'invalid_dataset' | 'band_not_allowed';

export class DiagramRulesError extends Error {
  constructor(readonly code: DiagramRuleCode) {
    super(code);
    this.name = 'DiagramRulesError';
  }
}

export interface DiagramReferenceBand {
  readonly lower: number;
  readonly upper: number;
}

export interface DiagramPointInput {
  readonly measuredAt: string;
  readonly value: number;
}

export interface DiagramItemInput {
  readonly label: string;
  readonly value: number;
  readonly referenceBand?: DiagramReferenceBand | null;
}

export interface DiagramInput {
  readonly patientId?: string;
  readonly testName?: string;
  readonly category: 'LINE_CHART' | 'BAR_CHART' | 'RADAR_CHART';
  readonly unit?: string | null;
  readonly recordedAt: string;
  readonly referenceBand?: DiagramReferenceBand | null;
  readonly points?: readonly DiagramPointInput[] | null;
  readonly items?: readonly DiagramItemInput[] | null;
}

/** Blank or omitted units become null. A unit longer than 40 characters is invalid. */
export function normalizeUnit(unit: string | null | undefined): string | null {
  if (unit === undefined || unit === null) {
    return null;
  }
  const trimmed = unit.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_UNIT_LENGTH) {
    throw new DiagramRulesError('invalid_dataset');
  }
  return trimmed;
}

/** Cross-field chart rules. Compares offset instants to `now`. No Nest or Luxon imports. */
export function assertDiagram(input: DiagramInput, now: Date): void {
  if (input.category !== 'LINE_CHART' && input.referenceBand != null) {
    throw new DiagramRulesError('band_not_allowed');
  }
  normalizeUnit(input.unit);
  const recordedAt = parseInstant(input.recordedAt);
  if (recordedAt.getTime() > now.getTime()) {
    throw new DiagramRulesError('invalid_dataset');
  }
  assertBand(input.referenceBand);

  if (input.category === 'LINE_CHART') {
    assertLine(input.points, recordedAt);
    return;
  }
  assertItems(input.items, input.category);
}

function assertLine(
  points: readonly DiagramPointInput[] | null | undefined,
  recordedAt: Date,
): void {
  if (points === undefined || points === null || points.length === 0) {
    throw new DiagramRulesError('invalid_dataset');
  }
  if (points.length > MAX_CHART_POINTS) {
    throw new DiagramRulesError('invalid_dataset');
  }
  const seen = new Set<number>();
  for (const point of points) {
    if (!Number.isFinite(point.value)) {
      throw new DiagramRulesError('invalid_dataset');
    }
    const measuredAt = parseInstant(point.measuredAt);
    if (measuredAt.getTime() > recordedAt.getTime()) {
      throw new DiagramRulesError('invalid_dataset');
    }
    if (seen.has(measuredAt.getTime())) {
      throw new DiagramRulesError('invalid_dataset');
    }
    seen.add(measuredAt.getTime());
  }
}

function assertItems(
  items: readonly DiagramItemInput[] | null | undefined,
  category: 'BAR_CHART' | 'RADAR_CHART',
): void {
  if (items === undefined || items === null || items.length === 0) {
    throw new DiagramRulesError('invalid_dataset');
  }
  if (items.length > MAX_CHART_POINTS) {
    throw new DiagramRulesError('invalid_dataset');
  }
  if (category === 'RADAR_CHART' && items.length < 3) {
    throw new DiagramRulesError('invalid_dataset');
  }
  const labels = new Set<string>();
  for (const item of items) {
    const label = item.label.trim();
    if (label.length === 0 || !Number.isFinite(item.value)) {
      throw new DiagramRulesError('invalid_dataset');
    }
    if (labels.has(label)) {
      throw new DiagramRulesError('invalid_dataset');
    }
    labels.add(label);
    assertBand(item.referenceBand);
  }
}

function assertBand(band: DiagramReferenceBand | null | undefined): void {
  if (band == null) {
    return;
  }
  if (!Number.isFinite(band.lower) || !Number.isFinite(band.upper) || band.lower > band.upper) {
    throw new DiagramRulesError('invalid_dataset');
  }
}

function parseInstant(value: string): Date {
  if (!OFFSET_INSTANT.test(value)) {
    throw new DiagramRulesError('invalid_dataset');
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new DiagramRulesError('invalid_dataset');
  }
  return parsed;
}
