import { createParamDecorator, ExecutionContext } from '@nestjs/common';

import type { AuthContext } from '../guards/jwt-auth.guard';

/**
 * Injects the verified access-credential claims attached by JwtAuthGuard.
 * Only valid inside guarded routes (the global guard populates request.authContext).
 */
export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const request = ctx.switchToHttp().getRequest<{ authContext?: AuthContext }>();
    if (!request.authContext) {
      throw new Error('CurrentAuth used on a route without an authenticated context');
    }
    return request.authContext;
  },
);
