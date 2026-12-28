import { JwtService } from '@nestjs/jwt';
import jwt from 'jsonwebtoken';

import { TokenInvalidError } from '../../src/modules/auth/errors';
import { TokenService } from '../../src/modules/auth/token.service';

const ACCESS_SECRET = 'unit-test-access-secret-0123456789abcdef';
const RENEWAL_SECRET = 'unit-test-renewal-secret-0123456789abcdef';

const CONFIG = {
  authJwtSecret: ACCESS_SECRET,
  authJwtRenewalSecret: RENEWAL_SECRET,
} as const;

function newService(): TokenService {
  return new TokenService(new JwtService(), CONFIG);
}

describe('TokenService verify algorithms (unit)', () => {
  const accessClaims = {
    sub: '11111111-1111-4111-8111-111111111111',
    role: 'PATIENT',
    tid: '55555555-5555-4555-8555-555555555555' as string | null,
    sid: '22222222-2222-4222-8222-222222222222',
    jti: '33333333-3333-4333-8333-333333333333',
  };

  const renewalClaims = {
    sub: '11111111-1111-4111-8111-111111111111',
    sid: '22222222-2222-4222-8222-222222222222',
    jti: '44444444-4444-4444-8444-444444444444',
    typ: 'renewal',
  };

  it('accepts HS256 access and renewal tokens', () => {
    const service = newService();
    const access = service.signAccessToken(
      { ...accessClaims, role: 'PATIENT' },
      900,
    );
    const renewal = service.signRenewalToken(
      { ...renewalClaims, typ: 'renewal' },
      604_800,
    );
    expect(service.verifyAccess(access).sub).toBe(accessClaims.sub);
    expect(service.verifyRenewal(renewal).jti).toBe(renewalClaims.jti);
  });

  it('rejects an access token signed with a non-HS256 algorithm', () => {
    const service = newService();
    const token = jwt.sign(accessClaims, ACCESS_SECRET, {
      algorithm: 'HS384',
      expiresIn: 900,
    });
    expect(() => service.verifyAccess(token)).toThrow(TokenInvalidError);
  });

  it('rejects a renewal token signed with a non-HS256 algorithm', () => {
    const service = newService();
    const token = jwt.sign(renewalClaims, RENEWAL_SECRET, {
      algorithm: 'HS384',
      expiresIn: 604_800,
    });
    expect(() => service.verifyRenewal(token)).toThrow(TokenInvalidError);
  });
});
