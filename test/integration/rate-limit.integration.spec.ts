import { Logger, type INestApplication } from '@nestjs/common';
import Dockerode from 'dockerode';
import request from 'supertest';

import {
  bootAppAgainst,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const docker = new Dockerode();

const LIMIT_ENV: Record<string, string> = {
  RATE_LIMIT_ENABLED: 'true',
  RATE_LIMIT_CLINIC_MAX: '8',
  RATE_LIMIT_CREDENTIAL_MAX: '5',
  RATE_LIMIT_DOCS_MAX: '2',
  TRUST_PROXY: 'true',
};

function client(ip: string): { 'X-Forwarded-For': string } {
  return { 'X-Forwarded-For': ip };
}

async function waitForNextMinute(): Promise<void> {
  const msIntoMinute = Date.now() % 60_000;
  const waitMs = 60_000 - msIntoMinute + 50;
  await new Promise((resolve) => setTimeout(resolve, waitMs));
}

describe('request limits (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  const warnLines: string[] = [];
  let warnSpy: jest.SpiedFunction<Logger['warn']> | undefined;

  beforeAll(async () => {
    appRef = await createIntegrationApp(LIMIT_ENV);
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      warnLines.push(String(message));
    });
  });

  afterAll(async () => {
    warnSpy?.mockRestore();
    await destroyIntegrationApp(appRef);
  });

  it('refuses the clinic request after the configured maximum with a localized wait', async () => {
    const ip = '203.0.113.10';
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set(client(ip))
        .expect(401);
    }
    const refused = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(client(ip))
      .expect(429);

    expect(refused.body.error).toBe('RATE_LIMITED');
    expect(refused.body.message).toMatch(/Too many requests\. Try again in \d+ seconds\./);
    expect(refused.body.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(refused.headers['retry-after']).toBe(String(refused.body.details.retryAfterSeconds));
    expect(refused.body.remaining).toBeUndefined();
    expect(JSON.stringify(refused.body)).not.toMatch(/remaining/i);
    expect(
      warnLines.some(
        (line) =>
          line.includes('rate-limit exceeded') &&
          line.includes(`client=${ip}`) &&
          line.includes('bucket=clinic'),
      ),
    ).toBe(true);
  });

  it('judges five credential attempts on their own merits and hides credential validity on the sixth', async () => {
    const ip = '203.0.113.11';
    for (let i = 0; i < 5; i += 1) {
      const attempt = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set(client(ip))
        .send({ email: 'nobody@example.com', password: 'wrong-password' });
      expect(attempt.status).not.toBe(429);
    }
    const sixth = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(client(ip))
      .send({ email: 'nobody@example.com', password: 'wrong-password' })
      .expect(429);
    expect(sixth.body.error).toBe('RATE_LIMITED');
    expect(String(sixth.body.message)).not.toMatch(/invalid email or password/i);
    expect(sixth.body.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it('counts catalog browsing separately from the clinic allowance', async () => {
    const ip = '203.0.113.12';
    await request(app.getHttpServer()).get('/api/docs').set(client(ip)).expect(200);
    await request(app.getHttpServer()).get('/api/docs-json').set(client(ip)).expect(200);
    const catalogRefused = await request(app.getHttpServer())
      .get('/api/docs')
      .set(client(ip))
      .expect(429);
    expect(catalogRefused.body.error).toBe('RATE_LIMITED');

    await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(401);
  });

  it('does not let an exhausted clinic allowance block catalog browsing', async () => {
    const ip = '203.0.113.13';
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(401);
    }
    await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(429);
    await request(app.getHttpServer()).get('/api/docs').set(client(ip)).expect(200);
  });

  it('never refuses or counts the health probe', async () => {
    const ip = '203.0.113.14';
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(401);
    }
    await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(429);
    for (let i = 0; i < 5; i += 1) {
      await request(app.getHttpServer()).get('/health').set(client(ip)).expect(200);
    }
  });

  it('leaves a second client address unaffected', async () => {
    const first = '203.0.113.15';
    const second = '203.0.113.16';
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(first)).expect(401);
    }
    await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(first)).expect(429);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(second)).expect(401);
  });

  it('still blocks a request at the start of the next clock minute after a full allowance', async () => {
    const ip = '203.0.113.17';
    const msIntoMinute = Date.now() % 60_000;
    if (msIntoMinute < 58_000) {
      await new Promise((resolve) => setTimeout(resolve, 58_000 - msIntoMinute));
    }
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(401);
    }
    await waitForNextMinute();
    await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(429);
  });

  it('allows the next request of that kind after waiting retryAfterSeconds', async () => {
    const ip = '203.0.113.18';
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(401);
    }
    const refused = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(client(ip))
      .expect(429);
    const waitSeconds = refused.body.details.retryAfterSeconds as number;
    await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000 + 50));
    await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(401);
  });

  it('returns the Arabic 429 message when requested', async () => {
    const ip = '203.0.113.19';
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer()).get('/api/v1/auth/me').set(client(ip)).expect(401);
    }
    const refused = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(client(ip))
      .set('Accept-Language', 'ar')
      .expect(429);
    expect(refused.body.message).toMatch(/طلبات كثيرة جداً/);
    expect(refused.body.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it('fails credential counting closed and keeps clinic, catalog, and health available when Redis is stopped', async () => {
    const redis = docker.getContainer(appRef!.infra.redis.getId());
    await redis.stop();
    try {
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set(client('203.0.113.20'))
        .send({ email: 'nobody@example.com', password: 'wrong-password' })
        .expect(503);
      expect(login.body.error).toBe('SERVICE_UNAVAILABLE');
      expect(login.body.message).toBe(
        'Sign-in is temporarily unavailable. Please try again shortly.',
      );

      await request(app.getHttpServer())
        .post('/api/v1/demo/validate')
        .set(client('203.0.113.20'))
        .send({ email: 'pat@example.com', age: 30 })
        .expect(201);
      await request(app.getHttpServer())
        .get('/api/docs')
        .set(client('203.0.113.21'))
        .expect(200);
      await request(app.getHttpServer()).get('/health').expect(200);
    } finally {
      await redis.start();
    }
  });

  it('ignores a forged X-Forwarded-For when TRUST_PROXY is false', async () => {
    const untrusted = await bootAppAgainst(appRef!.infra, {
      ...LIMIT_ENV,
      TRUST_PROXY: 'false',
    });
    try {
      for (let i = 0; i < 8; i += 1) {
        await request(untrusted.getHttpServer())
          .get('/api/v1/auth/me')
          .set('X-Forwarded-For', `198.51.100.${i + 1}`)
          .expect(401);
      }
      await request(untrusted.getHttpServer())
        .get('/api/v1/auth/me')
        .set('X-Forwarded-For', '198.51.100.99')
        .expect(429);
    } finally {
      await untrusted.close();
    }
  });
});
