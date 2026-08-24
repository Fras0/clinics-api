import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import {
  startInfrastructure,
  stopInfrastructure,
  type InfrastructureHandles,
} from './containers';

export interface AppTestContext {
  app: INestApplication;
  infra: InfrastructureHandles;
}

const TEST_AUTH_ENV: Readonly<Record<string, string>> = {
  AUTH_JWT_SECRET: 'integration-test-access-secret-0123456789abcdef',
  AUTH_JWT_RENEWAL_SECRET: 'integration-test-renewal-secret-0123456789abcdef',
};

/**
 * Boots the REAL application (AppModule) against disposable real stores and
 * applies the same runtime wiring as src/main.ts (global prefix, exclusions).
 * AppModule is imported dynamically AFTER environment variables are set because
 * it eagerly validates the environment at import time (FR-001).
 */
export async function createIntegrationApp(
  env?: Record<string, string>,
): Promise<AppTestContext> {
  const infra = await startInfrastructure();
  process.env['NODE_ENV'] = process.env['NODE_ENV'] ?? 'test';
  // ALWAYS rebind to THIS call's containers — a previous suite in the same
  // worker may have left a DATABASE_URL pointing at already-stopped stores.
  process.env['DATABASE_URL'] = infra.postgres.getConnectionUri();
  process.env['REDIS_URL'] = infra.redis.getConnectionUrl();
  for (const [key, value] of Object.entries(TEST_AUTH_ENV)) {
    process.env[key] = value;
  }
  for (const [key, value] of Object.entries(env ?? {})) {
    process.env[key] = value;
  }

  const moduleRef = await Test.createTestingModule({
    imports: [(await import('../../src/app.module')).AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  await app.init();
  return { app, infra };
}

export async function destroyIntegrationApp(ctx: AppTestContext | undefined): Promise<void> {
  if (ctx?.app) {
    await ctx.app.close();
  }
  if (ctx?.infra) {
    await stopInfrastructure(ctx.infra);
  }
}
