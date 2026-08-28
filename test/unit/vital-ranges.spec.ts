import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import {
  isWithinRange,
  VITAL_RANGES,
  type VitalMeasurement,
} from '../../src/common/vitals/vital-ranges';
import { VitalsDto } from '../../src/modules/medical-records/dto/vitals.dto';

/** Bounds documented in specs/006-clinical-records-followups/data-model.md */
const DATA_MODEL_BOUNDS: Readonly<Record<VitalMeasurement, { min: number; max: number }>> = {
  temperatureCelsius: { min: 25.0, max: 45.0 },
  systolicMmHg: { min: 50, max: 300 },
  diastolicMmHg: { min: 20, max: 200 },
  pulseBpm: { min: 20, max: 300 },
  respiratoryRatePerMin: { min: 4, max: 80 },
  oxygenSaturationPct: { min: 50, max: 100 },
  weightKg: { min: 0.2, max: 500.0 },
  heightCm: { min: 20.0, max: 260.0 },
};

describe('vital-ranges (FR-005a)', () => {
  it('matches the data-model bounds table (T089 parity)', () => {
    expect(VITAL_RANGES).toEqual(DATA_MODEL_BOUNDS);
  });

  describe.each(Object.keys(VITAL_RANGES) as VitalMeasurement[])('%s', (measurement) => {
    const { min, max } = VITAL_RANGES[measurement];

    it('accepts lower and upper bounds', () => {
      expect(isWithinRange(measurement, min)).toBe(true);
      expect(isWithinRange(measurement, max)).toBe(true);
    });

    it('rejects just outside both bounds', () => {
      expect(isWithinRange(measurement, min - 0.1)).toBe(false);
      expect(isWithinRange(measurement, max + 0.1)).toBe(false);
    });
  });

  describe('blood pressure order (inverted pair)', () => {
    it('rejects systolic less than or equal to diastolic via VitalsDto', () => {
      const dto = plainToInstance(VitalsDto, { systolicMmHg: 80, diastolicMmHg: 120 });
      const errors = validateSync(dto);
      expect(errors.some((e) => e.constraints?.bloodPressureOrder !== undefined)).toBe(true);
    });

    it('accepts systolic greater than diastolic', () => {
      const dto = plainToInstance(VitalsDto, { systolicMmHg: 120, diastolicMmHg: 80 });
      expect(validateSync(dto)).toHaveLength(0);
    });

    it('allows absent blood pressure measurements', () => {
      const dto = plainToInstance(VitalsDto, { pulseBpm: 72 });
      expect(validateSync(dto)).toHaveLength(0);
    });
  });
});
