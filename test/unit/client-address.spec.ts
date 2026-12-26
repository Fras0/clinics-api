import { normalizeClientAddress } from '../../src/common/rate-limit/client-address';

describe('normalizeClientAddress (unit)', () => {
  it('strips IPv6-mapped IPv4 addresses', () => {
    expect(normalizeClientAddress(':ffff:127.0.0.1')).toBe('127.0.0.1');
  });

  it('leaves a plain IPv4 or IPv6 address unchanged', () => {
    expect(normalizeClientAddress('127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeClientAddress('2001:db8::1')).toBe('2001:db8::1');
  });

  it('maps empty input to unknown', () => {
    expect(normalizeClientAddress('')).toBe('unknown');
  });
});
