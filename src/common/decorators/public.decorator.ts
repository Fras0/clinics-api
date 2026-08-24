import { SetMetadata } from '@nestjs/common';

/**
 * Marks a route as publicly reachable, opting it out of the globally registered
 * JwtAuthGuard (secure-by-default: every route requires a valid Bearer access
 * credential unless explicitly decorated).
 */
export const IS_PUBLIC_KEY = 'isPublic';

export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_PUBLIC_KEY, true);
