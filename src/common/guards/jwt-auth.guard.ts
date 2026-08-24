import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { Role } from '@prisma/client';

import { TokenService } from '../../modules/auth/token.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/** Verified access-credential claims attached to protected requests. */
export interface AuthContext {
  userId: string;
  role: Role;
  sessionId: string;
}

interface GuardRequest {
  headers?: Record<string, string | string[] | undefined>;
  authContext?: AuthContext;
}

/**
 * Global bearer-access-credential enforcement (FR-009): every route requires a
 * valid unexpired access credential unless decorated `@Public()`. Verified
 * claims land on `request.authContext`; any failure answers the generic,
 * localized `auth.access_invalid` envelope via the global filter.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<GuardRequest>();
    const header = request.headers?.['authorization'];
    const token = typeof header === 'string' ? header.trim() : '';
    if (!token.toLowerCase().startsWith('bearer ')) {
      throw unauthorized();
    }
    try {
      const claims = this.tokens.verifyAccess(token.slice('bearer '.length).trim());
      request.authContext = {
        userId: claims.sub,
        role: claims.role,
        sessionId: claims.sid,
      };
      return true;
    } catch {
      throw unauthorized();
    }
  }
}

function unauthorized(): UnauthorizedException {
  return new UnauthorizedException({
    statusCode: 401,
    error: 'AUTHENTICATION_ERROR',
    messageKey: 'auth.access_invalid',
  });
}
