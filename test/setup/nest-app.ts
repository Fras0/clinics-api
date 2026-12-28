import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import helmet from 'helmet';

import { loadConfiguration } from '../../src/config/configuration';
import { configureHttpApp } from '../../src/configure-http-app';
import { startInfrastructure, stopInfrastructure, type InfrastructureHandles } from './containers';
import { applyMigrations } from './migrations';
import { startOpenTelemetry } from '../../src/observability/otel';

export const DEFAULT_TENANT_ID = '00000000-0000-4000-8000-000000000001';
export const DEFAULT_TENANT_SLUG = 'default';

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
export async function createIntegrationApp(env?: Record<string, string>): Promise<AppTestContext> {
  const infra = await startInfrastructure();
  const migration = await applyMigrations(infra.postgres.getConnectionUri());
  if (migration.code !== 0) {
    await stopInfrastructure(infra);
    throw new Error(`prisma migrate deploy failed: ${migration.output}`);
  }
  const app = await bootAppAgainst(infra, env);
  return { app, infra };
}

/**
 * Boots an INDEPENDENT application instance against EXISTING infrastructure
 * (separate DI container, separate Prisma pool and Redis connection) — the
 * in-process equivalent of restarting the API service while stores persist
 * (FR-006 restart-survival tests).
 */
export async function bootAppAgainst(
  infra: InfrastructureHandles,
  env?: Record<string, string>,
): Promise<INestApplication> {
  // ALWAYS rebind to THIS infra — a previous suite in the same worker may have
  // left environment variables pointing at already-stopped stores.
  process.env['NODE_ENV'] = process.env['NODE_ENV'] ?? 'test';
  process.env['RATE_LIMIT_ENABLED'] = 'false';
  process.env['API_DOCS_ENABLED'] = 'true';
  process.env['DATABASE_URL'] = infra.postgres.getConnectionUri();
  process.env['REDIS_URL'] = infra.redis.getConnectionUrl();
  const storageEndpoint = infra.rustfs.getEndpoint();
  process.env['STORAGE_ENDPOINT'] = storageEndpoint;
  process.env['STORAGE_PUBLIC_ENDPOINT'] = storageEndpoint;
  process.env['STORAGE_BUCKET'] = infra.rustfs.getBucket();
  process.env['STORAGE_REGION'] = 'us-east-1';
  process.env['STORAGE_FORCE_PATH_STYLE'] = 'true';
  process.env['STORAGE_ACCESS_KEY'] = infra.rustfs.getAccessKey();
  process.env['STORAGE_SECRET_KEY'] = infra.rustfs.getSecretKey();
  for (const [key, value] of Object.entries(TEST_AUTH_ENV)) {
    process.env[key] = value;
  }
  for (const [key, value] of Object.entries(env ?? {})) {
    process.env[key] = value;
  }

  const migration = await applyMigrations(infra.postgres.getConnectionUri());
  if (migration.code !== 0) {
    throw new Error(`prisma migrate deploy failed: ${migration.output}`);
  }

  startOpenTelemetry(process.env['OTEL_EXPORTER_OTLP_ENDPOINT']);

  const moduleRef = await Test.createTestingModule({
    imports: [(await import('../../src/app.module')).AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  const config = loadConfiguration();
  app.use(
    helmet({
      contentSecurityPolicy: config.apiDocsEnabled ? false : undefined,
    }),
  );
  configureHttpApp(app, config);
  await app.init();
  return app;
}

export async function destroyIntegrationApp(ctx: AppTestContext | undefined): Promise<void> {
  if (ctx?.app) {
    await ctx.app.close();
  }
  if (ctx?.infra) {
    await stopInfrastructure(ctx.infra);
  }
}
