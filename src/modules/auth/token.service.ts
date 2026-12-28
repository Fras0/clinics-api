import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';

import type { Role } from '@prisma/client';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';

import { TokenInvalidError } from './errors';

/** Claims carried by every short-lived access credential (data-model.md). */
export interface AccessClaims {
  sub: string;
  role: Role;
  tid: string | null;
  sid: string;
  jti: string;
}

/** Claims carried by every long-lived renewal credential — distinct secret + typ. */
export interface RenewalClaims {
  sub: string;
  sid: string;
  jti: string;
  typ: 'renewal';
}

/** Verified payloads keep the standard-registered iat/exp timing claims. */
export type VerifiedAccessClaims = AccessClaims & { iat: number; exp: number };
export type VerifiedRenewalClaims = RenewalClaims & { iat: number; exp: number };

interface AccessPayload extends AccessClaims {
  iat?: number;
  exp?: number;
}

interface RenewalPayload extends RenewalClaims {
  iat?: number;
  exp?: number;
}

const ROLES: ReadonlySet<string> = new Set<Role>([
  'SUPER_ADMIN',
  'ADMIN',
  'DOCTOR',
  'RECEPTIONIST',
  'PATIENT',
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Signs and verifies both credential types (contracts/internal-services.md).
 * HS256 via @nestjs/jwt with two DISTINCT secrets so a credential of one type
 * can never be presented as the other; `typ:'renewal'` is additionally checked
 * at verification time. All failures surface as typed TokenInvalidError — raw
 * library errors never escape.
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(APP_CONFIG)
    private readonly config: Pick<
      ApplicationConfiguration,
      'authJwtSecret' | 'authJwtRenewalSecret'
    >,
  ) {}

  signAccessToken(claims: AccessClaims, ttlSeconds: number): string {
    return this.jwt.sign(
      { ...claims },
      { secret: this.config.authJwtSecret, expiresIn: ttlSeconds },
    );
  }

  signRenewalToken(claims: RenewalClaims, ttlSeconds: number): string {
    return this.jwt.sign(
      { ...claims },
      { secret: this.config.authJwtRenewalSecret, expiresIn: ttlSeconds },
    );
  }

  verifyAccess(token: string): VerifiedAccessClaims {
    try {
      const payload = this.jwt.verify<AccessPayload>(token, {
        secret: this.config.authJwtSecret,
        algorithms: ['HS256'],
      });
      return assertAccessClaims(payload);
    } catch (error) {
      if (error instanceof TokenInvalidError) {
        throw error;
      }
      throw new TokenInvalidError();
    }
  }

  verifyRenewal(token: string): VerifiedRenewalClaims {
    try {
      const payload = this.jwt.verify<RenewalPayload>(token, {
        secret: this.config.authJwtRenewalSecret,
        algorithms: ['HS256'],
      });
      return assertRenewalClaims(payload);
    } catch (error) {
      if (error instanceof TokenInvalidError) {
        throw error;
      }
      throw new TokenInvalidError();
    }
  }

  /** sha256 hex of the raw token — the ONLY persisted form (FR-010). */
  digest(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }
}

function assertAccessClaims(payload: unknown): VerifiedAccessClaims {
  if (typeof payload !== 'object' || payload === null) {
    throw new TokenInvalidError();
  }
  const candidate = payload as Partial<AccessPayload>;
  const role = candidate.role;
  const tid = candidate.tid;
  if (
    !isNonEmptyString(candidate.sub) ||
    !isNonEmptyString(candidate.sid) ||
    !isNonEmptyString(candidate.jti) ||
    (tid !== null && !isNonEmptyString(tid)) ||
    typeof role !== 'string' ||
    !ROLES.has(role) ||
    typeof candidate.iat !== 'number' ||
    typeof candidate.exp !== 'number'
  ) {
    throw new TokenInvalidError();
  }
  return {
    sub: candidate.sub,
    sid: candidate.sid,
    jti: candidate.jti,
    tid,
    role,
    iat: candidate.iat,
    exp: candidate.exp,
  };
}

function assertRenewalClaims(payload: unknown): VerifiedRenewalClaims {
  if (typeof payload !== 'object' || payload === null) {
    throw new TokenInvalidError();
  }
  const candidate = payload as Partial<RenewalPayload>;
  if (
    !isNonEmptyString(candidate.sub) ||
    !isNonEmptyString(candidate.sid) ||
    !isNonEmptyString(candidate.jti) ||
    candidate.typ !== 'renewal' ||
    typeof candidate.iat !== 'number' ||
    typeof candidate.exp !== 'number'
  ) {
    throw new TokenInvalidError();
  }
  return {
    sub: candidate.sub,
    sid: candidate.sid,
    jti: candidate.jti,
    typ: 'renewal',
    iat: candidate.iat,
    exp: candidate.exp,
  };
}
