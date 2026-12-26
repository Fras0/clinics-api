import { resolveRequestId } from '../../src/common/logging/request-id.middleware';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('resolveRequestId (unit)', () => {
  it('reuses a 1-128 character value of letters, digits, hyphen, or underscore', () => {
    expect(resolveRequestId('check-1')).toBe('check-1');
    expect(resolveRequestId('A_b-9')).toBe('A_b-9');
    expect(resolveRequestId('a'.repeat(128))).toBe('a'.repeat(128));
  });

  it('generates a UUID when the value is missing, empty, too long, or illegal', () => {
    expect(resolveRequestId(undefined)).toMatch(UUID_PATTERN);
    expect(resolveRequestId('')).toMatch(UUID_PATTERN);
    expect(resolveRequestId('a'.repeat(129))).toMatch(UUID_PATTERN);
    expect(resolveRequestId('has space')).toMatch(UUID_PATTERN);
    expect(resolveRequestId('slash/id')).toMatch(UUID_PATTERN);
  });

  it('does not import Nest', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync('src/common/logging/request-id.middleware.ts', 'utf8'),
    );
    expect(source).not.toMatch(/@nestjs\//);
  });
});
