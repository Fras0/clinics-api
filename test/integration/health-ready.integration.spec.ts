import Dockerode from 'dockerode';
import request from 'supertest';

import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

const docker = new Dockerode();

describe('request identity and split health probes (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
  });

  afterAll(async () => {
    if (appRef) {
      try {
        await docker.getContainer(appRef.infra.redis.getId()).unpause();
      } catch {
        // Already running.
      }
      try {
        await docker.getContainer(appRef.infra.postgres.getId()).unpause();
      } catch {
        // Already running.
      }
    }
    await destroyIntegrationApp(appRef);
  });

  it('echoes a valid incoming X-Request-Id and generates one when missing', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const reused = await request(appRef.app.getHttpServer())
      .get('/health')
      .set('X-Request-Id', 'check-1')
      .expect(200);
    expect(reused.headers['x-request-id']).toBe('check-1');

    const generated = await request(appRef.app.getHttpServer()).get('/health').expect(200);
    expect(generated.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('keeps /health/live public and independent of dependencies', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const live = await request(appRef.app.getHttpServer()).get('/health/live').expect(200);
    expect(live.body).toEqual({ status: 'ok' });
  });

  it('reports ready when Postgres and Redis are up, and not ready when either is down', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const ready = await request(appRef.app.getHttpServer()).get('/health/ready').expect(200);
    expect(ready.body).toEqual({
      status: 'ready',
      components: { database: 'up', cacheLockStore: 'up' },
    });

    await docker.getContainer(appRef.infra.redis.getId()).pause();
    try {
      const redisDown = await request(appRef.app.getHttpServer()).get('/health/ready').expect(503);
      expect(redisDown.body.status).toBe('not_ready');
      expect(redisDown.body.components.cacheLockStore).toBe('down');
      await request(appRef.app.getHttpServer()).get('/health/live').expect(200);
    } finally {
      await docker.getContainer(appRef.infra.redis.getId()).unpause();
    }

    await docker.getContainer(appRef.infra.postgres.getId()).pause();
    try {
      const dbDown = await request(appRef.app.getHttpServer()).get('/health/ready').expect(503);
      expect(dbDown.body.status).toBe('not_ready');
      expect(dbDown.body.components.database).toBe('down');
    } finally {
      await docker.getContainer(appRef.infra.postgres.getId()).unpause();
    }
  });

  it('keeps the combined /health report and leaves all probes public', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const combined = await request(appRef.app.getHttpServer()).get('/health').expect(200);
    expect(combined.body.status).toBe('healthy');
    await request(appRef.app.getHttpServer()).get('/health/live').expect(200);
    await request(appRef.app.getHttpServer()).get('/health/ready').expect(200);
  });
});
