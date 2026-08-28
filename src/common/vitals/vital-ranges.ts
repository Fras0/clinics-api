/**
 * Closed vitals measurement set (FR-005b). Bounds match the migration CHECK
 * constraints in data-model.md — a unit test asserts they stay in sync.
 */
export type VitalMeasurement =
  | 'temperatureCelsius'
  | 'systolicMmHg'
  | 'diastolicMmHg'
  | 'pulseBpm'
  | 'respiratoryRatePerMin'
  | 'oxygenSaturationPct'
  | 'weightKg'
  | 'heightCm';

export interface VitalRange {
  readonly min: number;
  readonly max: number;
}

export const VITAL_RANGES: Readonly<Record<VitalMeasurement, VitalRange>> = {
  temperatureCelsius: { min: 25.0, max: 45.0 },
  systolicMmHg: { min: 50, max: 300 },
  diastolicMmHg: { min: 20, max: 200 },
  pulseBpm: { min: 20, max: 300 },
  respiratoryRatePerMin: { min: 4, max: 80 },
  oxygenSaturationPct: { min: 50, max: 100 },
  weightKg: { min: 0.2, max: 500.0 },
  heightCm: { min: 20.0, max: 260.0 },
};

export function isWithinRange(measurement: VitalMeasurement, value: number): boolean {
  const range = VITAL_RANGES[measurement];
  return value >= range.min && value <= range.max;
}
