export type RateLimitBucket = 'skip' | 'catalog' | 'credential' | 'clinic';

const CREDENTIAL_ROUTES: ReadonlySet<string> = new Set([
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/renew',
  'POST /api/v1/auth/reset-password',
]);

function pathnameOf(path: string): string {
  const withoutQuery = path.split('?')[0] ?? path;
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery.length > 0 ? withoutQuery : '/';
}

/**
 * Pure request classifier for the three sliding-window buckets.
 * Query strings are ignored. Credential routes match exactly; catalog routes
 * match by prefix. No Nest or Prisma imports.
 */
export function classifyRequest(method: string, path: string): RateLimitBucket {
  const verb = method.toUpperCase();
  const pathname = pathnameOf(path);

  if (verb === 'GET' && (pathname === '/health' || pathname === '/health/live' || pathname === '/health/ready')) {
    return 'skip';
  }
  if (
    pathname === '/api/docs' ||
    pathname === '/api/docs-json' ||
    pathname === '/api/docs-yaml' ||
    pathname.startsWith('/api/docs/')
  ) {
    return 'catalog';
  }
  if (CREDENTIAL_ROUTES.has(`${verb} ${pathname}`)) {
    return 'credential';
  }
  return 'clinic';
}
