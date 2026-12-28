import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { trace } from '@opentelemetry/api';
import type { Role, TenantStatus } from '@prisma/client';

import { RevocationCheckUnavailableError } from '../../modules/auth/errors';
import { RevocationRegistryService } from '../../modules/auth/revocation-registry.service';
import { SessionRegistryService } from '../../modules/auth/session-registry.service';
import { TokenService, type VerifiedAccessClaims } from '../../modules/auth/token.service';
import { PrismaService } from '../../modules/prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { setRequestAuthContext } from '../logging/request-context';

/** Verified access-credential claims attached to protected requests. */
export interface AuthContext {
  userId: string;
  role: Role;
  tenantId: string | null;
  sessionId: string;
  /** Unique per-credential identifier (research D10) — revocation key identity. */
  jti: string;
  /** Epoch-seconds expiry of the presented credential (research D10). */
  exp: number;
}

interface GuardRequest {
  headers?: Record<string, string | string[] | undefined>;
  originalUrl?: string;
  url?: string;
  authContext?: AuthContext;
}

/**
 * Global bearer-access-credential enforcement (FR-004/009): every route
 * requires a valid unexpired AND unrevoked access credential unless decorated
 * `@Public()`. After cryptographic verification the credential's `jti` is
 * checked against the Redis revocation registry; ANY failure — including an
 * unreachable registry (fail-closed) — answers the same generic localized
 * `auth.access_invalid` envelope via the global filter. Denial causes are
 * recorded ONLY in structured server logs (FR-011).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly revocations: RevocationRegistryService,
    private readonly sessions: SessionRegistryService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<GuardRequest>();
    const path = request.originalUrl ?? request.url ?? '/';
    const header = request.headers?.['authorization'];
    const token = typeof header === 'string' ? header.trim() : '';
    if (!token.toLowerCase().startsWith('bearer ')) {
      this.logger.warn(`event=auth_denied reason=no_credential path=${path} credentialId=none`);
      throw unauthorized();
    }

    let claims: VerifiedAccessClaims;
    try {
      claims = this.tokens.verifyAccess(token.slice('bearer '.length).trim());
    } catch {
      this.logger.warn(
        `event=auth_denied reason=invalid_credential path=${path} credentialId=none`,
      );
      throw unauthorized();
    }

    try {
      if (await this.revocations.isRevoked(claims.jti)) {
        this.logger.warn(
          `event=auth_denied reason=revoked path=${path} credentialId=${claims.jti}`,
        );
        throw unauthorized();
      }
      if (await this.revocations.isSessionRevoked(claims.sid)) {
        this.logger.warn(
          `event=auth_denied reason=session_revoked path=${path} credentialId=${claims.jti}`,
        );
        throw unauthorized();
      }
    } catch (error) {
      if (!(error instanceof RevocationCheckUnavailableError)) {
        throw error; // The revoked-denial above must not be swallowed.
      }
      // Registry outage ⇒ state unknowable ⇒ deny (never degrade to allow).
      this.logger.warn(
        `event=auth_denied reason=revocation_check_unavailable path=${path} credentialId=${claims.jti}`,
      );
      throw unauthorized();
    }

    let user: {
      id: string;
      role: Role;
      tenantId: string | null;
      status: 'ACTIVE' | 'SUSPENDED';
      sessionsInvalidBefore: Date;
      tenant: { id: string; status: TenantStatus } | null;
    } | null;
    try {
      user = await this.prisma.user.findUnique({
        where: { id: claims.sub },
        select: {
          id: true,
          role: true,
          tenantId: true,
          status: true,
          sessionsInvalidBefore: true,
          tenant: { select: { id: true, status: true } },
        },
      });
    } catch {
      this.logger.warn(
        `event=auth_denied reason=account_unreadable path=${path} credentialId=${claims.jti}`,
      );
      throw unauthorized();
    }

    const tenantInactive =
      user !== null && user.role !== 'SUPER_ADMIN' && user.tenant?.status !== 'ACTIVE';

    if (
      user === null ||
      user.status !== 'ACTIVE' ||
      user.role !== claims.role ||
      user.tenantId !== claims.tid ||
      tenantInactive ||
      claims.iat * 1000 < user.sessionsInvalidBefore.getTime()
    ) {
      if (user?.status === 'SUSPENDED') {
        try {
          await this.sessions.revokeAllSessionsForUser(user.id);
        } catch {
          this.logger.warn(
            `event=auth_denied reason=session_revoke_failed path=${path} credentialId=${claims.jti}`,
          );
          throw unauthorized();
        }
      }
      this.logger.warn(
        `event=auth_denied reason=live_account path=${path} credentialId=${claims.jti}`,
      );
      throw unauthorized();
    }

    request.authContext = {
      userId: claims.sub,
      role: claims.role,
      tenantId: claims.tid,
      sessionId: claims.sid,
      jti: claims.jti,
      exp: claims.exp,
    };
    setRequestAuthContext({
      userId: claims.sub,
      tenantId: claims.tid,
      sessionId: claims.sid,
      credentialId: claims.jti,
    });
    trace.getActiveSpan()?.setAttribute('clinic.tenant_id', claims.tid ?? 'platform');
    return true;
  }
}

function unauthorized(): UnauthorizedException {
  return new UnauthorizedException({
    statusCode: 401,
    error: 'AUTHENTICATION_ERROR',
    messageKey: 'auth.access_invalid',
  });
}
