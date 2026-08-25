import {
  Injectable,
  Logger,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { Role } from '@prisma/client';

import { ForbiddenAccessError } from '../../modules/auth/errors';

import { ROLES_KEY } from '../decorators/roles.decorator';
import type { AuthContext } from './jwt-auth.guard';

interface GuardRequest {
  originalUrl?: string;
  url?: string;
  authContext?: AuthContext;
}

/**
 * Global post-authentication authorization (FR-002/003): routes WITHOUT role
 * metadata are open to every authenticated role; routes declaring
 * `@Roles(...)` admit ONLY those roles. MUST be registered AFTER JwtAuthGuard
 * (APP_GUARD order = enforcement order): authentication and revocation checks
 * complete first, so a revoked credential answers 401 even where a mismatch
 * would also apply. Never inspects raw headers/tokens — only the populated
 * AuthContext. Denials have ZERO side effects: the handler is never reached.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredRoles === undefined || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<GuardRequest>();
    const path = request.originalUrl ?? request.url ?? '/';
    const auth: AuthContext | undefined = request.authContext;

    if (auth === undefined || !requiredRoles.includes(auth.role)) {
      // Cause stays server-side only (FR-010/011); body never names roles.
      this.logger.warn(
        `event=authz_forbidden userId=${auth?.userId ?? 'none'} role=${auth?.role ?? 'none'} requiredCount=${requiredRoles.length} path=${path}`,
      );
      throw new ForbiddenAccessError();
    }
    return true;
  }
}
