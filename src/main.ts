import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';

import { JsonLogger } from './common/logging/json-logger';
import { startOpenTelemetry } from './observability/otel';

import {
  EnvironmentValidationError,
  formatValidationReport,
  loadConfiguration,
  type ApplicationConfiguration,
} from './config/configuration';
import { AppModule } from './app.module';
import { configureHttpApp } from './configure-http-app';

async function bootstrap(): Promise<ApplicationConfiguration> {
  // 1. Validate the environment BEFORE anything else — abort non-zero with ONE
  //    aggregate report naming every offending setting (FR-001 / SC-001).
  let config: ApplicationConfiguration;
  try {
    config = loadConfiguration();
  } catch (err) {
    if (err instanceof EnvironmentValidationError) {
      console.error(formatValidationReport(err));
    } else {
      console.error('Unexpected startup failure:', err);
    }
    process.exit(1);
  }

  startOpenTelemetry(config.otelExporterOtlpEndpoint);

  const app = await NestFactory.create(AppModule, {
    logger: new JsonLogger({ instanceId: config.instanceId, env: config.nodeEnv }),
  });
  app.use(
    helmet({
      contentSecurityPolicy: config.apiDocsEnabled ? false : undefined,
    }),
  );

  // Business routes live under /api/v1; probe endpoints (e.g. GET /health) are
  // exempt and stay on the un-versioned root path (FR-003).
  configureHttpApp(app, config);

  // No DDL runs at boot (FR-022): schema changes are applied exclusively via
  // explicit `prisma migrate` commands before/alongside deployment.

  // 2. Graceful shutdown (US1-4): SIGTERM/SIGINT stop accepting connections and
  //    drain in-flight requests within a bounded window, then module teardown
  //    releases Prisma connections followed by Redis (see AppModule import order).
  app.enableShutdownHooks();
  const armForceExit = (): void => {
    const timer = setTimeout(() => {
      console.error(
        `Graceful shutdown window (${config.gracefulShutdownTimeoutMs} ms) exceeded — forcing exit`,
      );
      process.exit(0);
    }, config.gracefulShutdownTimeoutMs);
    timer.unref();
  };
  process.once('SIGTERM', armForceExit);
  process.once('SIGINT', armForceExit);

  // 3. Start listening only after dependencies are connected via module init.
  await app.listen(config.port);
  return config;
}

void bootstrap();
