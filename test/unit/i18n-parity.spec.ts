import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

function listJsonFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      files.push(...listJsonFiles(full));
    } else if (extname(name) === '.json') {
      files.push(full);
    }
  }
  return files;
}

type Catalog = Record<string, unknown>;

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') {
    return [prefix];
  }
  const record = value as Record<string, unknown>;
  return Object.keys(record).flatMap((key) =>
    flattenKeys(record[key], prefix.length > 0 ? `${prefix}.${key}` : key),
  );
}

function resolveKey(catalog: Catalog, key: string): unknown {
  return key.split('.').reduce<unknown>((acc, part) => {
    if (acc !== null && typeof acc === 'object') {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, catalog);
}

/**
 * FR-017 gate: every message key present in the English catalog MUST exist in the
 * Arabic catalog and vice versa — any divergence fails the verification gate.
 */
describe('i18n catalog parity (unit)', () => {
  const enDir = join(process.cwd(), 'src', 'i18n', 'en');
  const arDir = join(process.cwd(), 'src', 'i18n', 'ar');

  it('has both locale directories with at least one catalog', () => {
    expect(existsSync(enDir)).toBe(true);
    expect(existsSync(arDir)).toBe(true);
    expect(listJsonFiles(enDir).length).toBeGreaterThan(0);
    expect(listJsonFiles(arDir).length).toBeGreaterThan(0);
  });

  it('mirrors the exact same file set in both locales', () => {
    const enFiles = listJsonFiles(enDir)
      .map((f) => relative(enDir, f))
      .sort();
    const arFiles = listJsonFiles(arDir)
      .map((f) => relative(arDir, f))
      .sort();
    expect(arFiles).toEqual(enFiles);
  });

  it('has identical key sets per catalog file (FR-017)', () => {
    for (const enFile of listJsonFiles(enDir)) {
      const rel = relative(enDir, enFile);
      const arFile = join(arDir, rel);
      if (!existsSync(arFile)) {
        throw new Error(`Catalog ${rel} missing in ar locale`);
      }
      const enKeys = flattenKeys(JSON.parse(readFileSync(enFile, 'utf8')) as Catalog).sort();
      const arKeys = flattenKeys(JSON.parse(readFileSync(arFile, 'utf8')) as Catalog).sort();
      expect({ catalog: rel, keys: arKeys }).toEqual({ catalog: rel, keys: enKeys });
    }
  });

  it('contains no empty translations in either locale', () => {
    for (const dir of [enDir, arDir]) {
      for (const file of listJsonFiles(dir)) {
        const catalog = JSON.parse(readFileSync(file, 'utf8')) as Catalog;
        for (const key of flattenKeys(catalog)) {
          const resolved = resolveKey(catalog, key);
          expect(typeof resolved).toBe('string');
          expect(resolved).not.toHaveLength(0);
        }
      }
    }
  });
});
