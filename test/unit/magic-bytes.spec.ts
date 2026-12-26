import { matchesDeclaredType } from '../../src/modules/storage/magic-bytes';

describe('matchesDeclaredType (unit)', () => {
  it('accepts JPEG, PNG, and PDF signatures for their declared types', () => {
    expect(matchesDeclaredType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true);
    expect(
      matchesDeclaredType(
        Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png',
      ),
    ).toBe(true);
    expect(matchesDeclaredType(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]), 'application/pdf')).toBe(
      true,
    );
  });

  it('rejects a text prefix declared as image/jpeg', () => {
    expect(matchesDeclaredType(Uint8Array.from(Buffer.from('not-a-jpeg-file')), 'image/jpeg')).toBe(
      false,
    );
  });

  it('rejects a prefix shorter than the signature', () => {
    expect(matchesDeclaredType(Uint8Array.from([0xff, 0xd8]), 'image/jpeg')).toBe(false);
    expect(matchesDeclaredType(Uint8Array.from([0x89, 0x50, 0x4e]), 'image/png')).toBe(false);
    expect(matchesDeclaredType(Uint8Array.from([0x25, 0x50]), 'application/pdf')).toBe(false);
  });

  it('does not import Nest or Prisma', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync('src/modules/storage/magic-bytes.ts', 'utf8'),
    );
    expect(source).not.toMatch(/@nestjs\//);
    expect(source).not.toMatch(/@prisma\//);
  });
});
