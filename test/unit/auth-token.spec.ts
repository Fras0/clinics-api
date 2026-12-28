import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';

import type { Role } from '@prisma/client';

import { TokenInvalidError } from '../../src/modules/auth/errors';
import { TokenService } from '../../src/modules/auth/token.service';

const ACCESS_SECRET = 'unit-test-access-secret-0123456789abcdef';
const RENEWAL_SECRET = 'unit-test-renewal-secret-0123456789abcdef';

const CONFIG = {
  authJwtSecret: ACCESS_SECRET,
  authJwtRenewalSecret: RENEWAL_SECRET,
  authAccessTtlSeconds: 900,
  authRenewalTtlSeconds: 604_800,
} as const;

function newService(): TokenService {
  return new TokenService(new JwtService(), CONFIG);
}

describe('TokenService (unit)', () => {
  let service: TokenService;

  beforeEach(() => {
    service = newService();
  });

  describe('access credentials', () => {
    const claims = {
      sub: '11111111-1111-4111-8111-111111111111',
      role: 'PATIENT' as Role,
      tid: '55555555-5555-4555-8555-555555555555' as string | null,
      sid: '22222222-2222-4222-8222-222222222222',
      jti: '33333333-3333-4333-8333-333333333333',
    };

    it('round-trips sign→verify preserving sub/role/tid/sid/jti claims', () => {
      const token = service.signAccessToken(claims, CONFIG.authAccessTtlSeconds);
      expect(service.verifyAccess(token)).toEqual({
        ...claims,
        iat: expect.any(Number),
        exp: expect.any(Number),
      });
    });

    it('supports SUPER_ADMIN role with tid: null', () => {
      const superAdminClaims = {
        ...claims,
        role: 'SUPER_ADMIN' as Role,
        tid: null,
      };
      const token = service.signAccessToken(superAdminClaims, CONFIG.authAccessTtlSeconds);
      expect(service.verifyAccess(token)).toEqual({
        ...superAdminClaims,
        iat: expect.any(Number),
        exp: expect.any(Number),
      });
    });

    it('rejects access tokens missing tid claim', () => {
      const missingTid = {
        sub: claims.sub,
        role: claims.role,
        sid: claims.sid,
        jti: claims.jti,
      };
      const token = new JwtService().sign(missingTid, { secret: ACCESS_SECRET });
      expect(() => service.verifyAccess(token)).toThrow(TokenInvalidError);
    });

    it('sets exp − iat equal to the configured TTL', () => {
      const token = service.signAccessToken(claims, CONFIG.authAccessTtlSeconds);
      const decoded = service.verifyAccess(token);
      expect(decoded.exp - decoded.iat).toBe(CONFIG.authAccessTtlSeconds);
    });

    it('rejects a tampered signature', () => {
      const token = service.signAccessToken(claims, CONFIG.authAccessTtlSeconds);
      const [header, body, signature] = token.split('.');
      expect(header).toBeDefined();
      expect(body).toBeDefined();
      const forgedSignature = 'A'.repeat(signature?.length ?? 0);
      if (forgedSignature === signature) {
        fail('forged signature must differ from the original');
      }
      expect(() => service.verifyAccess(`${header}.${body}.${forgedSignature}`)).toThrow(
        TokenInvalidError,
      );
    });

    it('rejects expired proofs', () => {
      const token = service.signAccessToken(claims, -10);
      expect(() => service.verifyAccess(token)).toThrow(TokenInvalidError);
    });

    it('rejects malformed input', () => {
      expect(() => service.verifyAccess('not-a-jwt')).toThrow(TokenInvalidError);
    });
  });

  describe('renewal credentials', () => {
    const claims = {
      sub: '11111111-1111-4111-8111-111111111111',
      sid: '22222222-2222-4222-8222-222222222222',
      jti: '44444444-4444-4444-8444-444444444444',
      typ: 'renewal' as const,
    };

    it('round-trips sign→verify preserving sub/sid/jti and typ', () => {
      const token = service.signRenewalToken(claims, CONFIG.authRenewalTtlSeconds);
      expect(service.verifyRenewal(token)).toEqual({
        ...claims,
        iat: expect.any(Number),
        exp: expect.any(Number),
      });
    });

    it('sets exp − iat equal to the configured TTL', () => {
      const token = service.signRenewalToken(claims, CONFIG.authRenewalTtlSeconds);
      const decoded = service.verifyRenewal(token);
      expect(decoded.exp - decoded.iat).toBe(CONFIG.authRenewalTtlSeconds);
    });

    it('refuses a renewal proof verified with the access secret (distinct secrets)', () => {
      const token = service.signRenewalToken(claims, CONFIG.authRenewalTtlSeconds);
      expect(() => service.verifyAccess(token)).toThrow(TokenInvalidError);
    });

    it('refuses a renewal-secret token missing the typ=renewal claim', () => {
      const unsigned = {
        sub: claims.sub,
        sid: claims.sid,
        jti: claims.jti,
      };
      const token = new JwtService().sign(unsigned, { secret: RENEWAL_SECRET });
      expect(() => service.verifyRenewal(token)).toThrow(TokenInvalidError);
    });

    it('rejects a tampered signature', () => {
      const token = service.signRenewalToken(claims, CONFIG.authRenewalTtlSeconds);
      const [header, body, signature] = token.split('.');
      expect(header).toBeDefined();
      expect(body).toBeDefined();
      const flipped = signature
        ? `${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`
        : 'x';
      expect(() => service.verifyRenewal(`${header}.${body}.${flipped}`)).toThrow(
        TokenInvalidError,
      );
    });

    it('rejects expired proofs', () => {
      const token = service.signRenewalToken(claims, -10);
      expect(() => service.verifyRenewal(token)).toThrow(TokenInvalidError);
    });
  });

  describe('digest()', () => {
    it('returns the lowercase sha256 hex digest of the raw token', () => {
      const raw = 'any-raw-token-value';
      const expected = createHash('sha256').update(raw, 'utf8').digest('hex');
      expect(service.digest(raw)).toBe(expected);
      expect(service.digest(raw)).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
