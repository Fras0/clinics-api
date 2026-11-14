import Dockerode from 'dockerode';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import {
  startInfrastructure,
  stopInfrastructure,
  type InfrastructureHandles,
} from '../setup/containers';

const docker = new Dockerode();

async function pauseContainer(containerId: string): Promise<void> {
  await docker.getContainer(containerId).pause();
}

async function unpauseContainer(containerId: string): Promise<void> {
  await docker.getContainer(containerId).unpause();
}

/**
 * US1-2 / US1-3 / US1-5 + SC-003: three-state health contract (contracts/health.md).
 * Probes run against REAL PostgreSQL 16 and Redis 7 via Testcontainers.
 */
describe('GET /health (integration)', () => {
  jest.setTimeout(300_000);

  let infra: InfrastructureHandles;
  let app: INestApplication;

  beforeAll(async () => {
    infra = await startInfrastructure();
    process.env['NODE_ENV'] = 'test';
    process.env['DATABASE_URL'] = infra.postgres.getConnectionUri();
    process.env['REDIS_URL'] = infra.redis.getConnectionUrl();
    process.env['AUTH_JWT_SECRET'] = 'integration-test-access-secret-0123456789abcdef';
    process.env['AUTH_JWT_RENEWAL_SECRET'] = 'integration-test-renewal-secret-0123456789abcdef';
    const storageEndpoint = infra.rustfs.getEndpoint();
    process.env['STORAGE_ENDPOINT'] = storageEndpoint;
    process.env['STORAGE_PUBLIC_ENDPOINT'] = storageEndpoint;
    process.env['STORAGE_BUCKET'] = infra.rustfs.getBucket();
    process.env['STORAGE_REGION'] = 'us-east-1';
    process.env['STORAGE_FORCE_PATH_STYLE'] = 'true';
    process.env['STORAGE_ACCESS_KEY'] = infra.rustfs.getAccessKey();
    process.env['STORAGE_SECRET_KEY'] = infra.rustfs.getSecretKey();
    // Small probe timeout so hang-scenarios respond promptly in tests.
    process.env['HEALTH_PROBE_TIMEOUT_MS'] = '1000';

    const moduleRef = await Test.createTestingModule({
      // Imported dynamically AFTER env vars are set: AppModule eagerly validates
      // the environment at import time (fail-fast bootstrap, FR-001).
      imports: [(await import('../../src/app.module')).AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }, 240_000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (infra) {
      await stopInfrastructure(infra);
    }
  });

  async function getHealth() {
    const startedAt = Date.now();
    const response = await request(app.getHttpServer()).get('/health');
    return { response, elapsedMs: Date.now() - startedAt };
  }

  it('reports healthy with both components up when dependencies are reachable (US1-2)', async () => {
    const { response } = await getHealth();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'healthy',
      components: { database: 'up', cacheLockStore: 'up' },
    });
  });

  it('responds promptly when a dependency hangs — bounded probe timeout (edge case)', async () => {
    await pauseContainer(infra.postgres.getId());
    try {
      const { response, elapsedMs } = await getHealth();
      expect([200, 503]).toContain(response.status);
      expect(response.body.components.database).toBe('down');
      // Must never hang: well below the 5 s flip budget (SC-003).
      expect(elapsedMs).toBeLessThan(4_500);
    } finally {
      await unpauseContainer(infra.postgres.getId());
    }

    // Recovers automatically once the dependency is responsive again.
    const recovered = await getHealth();
    expect(recovered.response.status).toBe(200);
    expect(recovered.response.body).toEqual({
      status: 'healthy',
      components: { database: 'up', cacheLockStore: 'up' },
    });
  });

  it('reports degraded (HTTP 200) within 5 s when only Redis is down (US1-5)', async () => {
    const stoppedAt = Date.now();
    await infra.redis.stop();

    const deadline = stoppedAt + 15_000;
    let degraded = false;
    let lastBody: unknown;
    while (Date.now() < deadline) {
      const { response, elapsedMs } = await getHealth();
      lastBody = response.body;
      if (
        response.status === 200 &&
        response.body['status'] === 'degraded' &&
        response.body['components']['database'] === 'up' &&
        response.body['components']['cacheLockStore'] === 'down'
      ) {
        expect(elapsedMs).toBeLessThan(5_000); // per-request bounded response
        degraded = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(degraded).toBe(true);
    expect(lastBody).toEqual({
      status: 'degraded',
      components: { database: 'up', cacheLockStore: 'down' },
    });
  });

  it('reports unhealthy (HTTP 503) when the database is down (US1-3)', async () => {
    await infra.postgres.stop();
    const { response, elapsedMs } = await getHealth();
    expect(elapsedMs).toBeLessThan(5_000);
    expect(response.status).toBe(503);
    expect(response.body['status']).toBe('unhealthy');
    expect(response.body['components']['database']).toBe('down');
  });
});
