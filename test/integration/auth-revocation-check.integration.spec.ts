import { INestApplication, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import Dockerode from 'dockerode';
import request from 'supertest';

import { CacheService } from '../../src/modules/redis/redis.service';
import {
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const REGISTER_URL = '/api/v1/auth/register';
const ME_URL = '/api/v1/auth/me';

const VALID_REGISTRATION = {
  tenantSlug: DEFAULT_TENANT_SLUG,
  email: 'revocation-check@example.com',
  password: 'patient-pass-1',
  fullName: 'Revocation Checker',
  phone: '+201234567891',
};

interface CapturedLog {
  level: 'log' | 'warn';
  message: string;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const payloadPart = token.split('.')[1];
  if (payloadPart === undefined) {
    throw new Error('malformed JWT — missing payload segment');
  }
  return JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
}

function withoutTimestamp(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null) {
    return {};
  }
  const copy = { ...(body as Record<string, unknown>) };
  delete copy['timestamp'];
  return copy;
}

function loggedLines(captured: CapturedLog[], fragment: string): string[] {
  return captured.filter((entry) => entry.message.includes(fragment)).map((e) => e.message);
}

async function registerUser(app: INestApplication, email: string): Promise<string> {
  const response = await request(app.getHttpServer())
    .post(REGISTER_URL)
    .send({ ...VALID_REGISTRATION, email })
    .expect(201);
  return response.body.tokens.accessToken as string;
}

/**
 * US1 (SC-001, SC-007): every protected request is checked against the
 * revocation registry; revoked credentials AND registry outages are denied with
 * the SAME uniform localized 401 envelope — fail-closed, never degrade to allow.
 */
describe('auth revocation check — deny-by-default registry enforcement (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let capturedLogs: CapturedLog[];

  beforeAll(async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      capturedLogs.push({ level: 'log', message: String(message) });
      return undefined as never;
    });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      capturedLogs.push({ level: 'warn', message: String(message) });
      return undefined as never;
    });
    capturedLogs = [];
    void logSpy;
    void warnSpy;

    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  beforeEach(async () => {
    capturedLogs.length = 0;
    await client.renewalCredential.deleteMany();
    await client.authSession.deleteMany();
    await client.patientProfile.deleteMany();
    await client.doctorProfile.deleteMany();
    await client.user.deleteMany();
  });

  it('(a) admits a valid unrevoked credential to a protected route', async () => {
    const accessToken = await registerUser(app, 'valid-flow@example.com');

    const response = await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(response.body.email).toBe('valid-flow@example.com');
  });

  it('(b) rejects a credential whose jti has a live revocation entry with the SAME envelope as the no-credential case', async () => {
    const accessToken = await registerUser(app, 'revoked@example.com');
    const claims = decodeJwtPayload(accessToken);
    const jti = String(claims['jti']);
    const exp = Number(claims['exp']);
    const sessionId = String(claims['sid']);
    const ttlSeconds = Math.max(Math.floor(exp - Date.now() / 1000), 1);

    const cache = app.get(CacheService);
    await cache.set(`auth:revoked:${jti}`, sessionId, ttlSeconds);

    const noCredential = await request(app.getHttpServer()).get(ME_URL).expect(401);
    const revoked = await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);

    expect(withoutTimestamp(revoked.body)).toEqual(withoutTimestamp(noCredential.body));
    expect(revoked.body.error).toBe('AUTHENTICATION_ERROR');
    expect(revoked.body.message).toBe(
      'Your session is invalid or has expired. Please sign in again',
    );

    const denialLines = loggedLines(capturedLogs, 'event=auth_denied reason=revoked');
    expect(
      denialLines.some(
        (line) => line.includes(`credentialId=${jti}`) && line.includes('path=/api/v1/auth/me'),
      ),
    ).toBe(true);
  });

  it('(c) fails CLOSED while the revocation store is unreachable and recovers when it returns', async () => {
    const survivingToken = await registerUser(app, 'outage-survivor@example.com');

    // Stop ONLY the Redis container — the API process stays up.
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const docker = new Dockerode();
    const redisContainer = docker.getContainer(appRef.infra.redis.getId());
    await redisContainer.stop();

    try {
      const duringOutage = await request(app.getHttpServer())
        .get(ME_URL)
        .set('Authorization', `Bearer ${survivingToken}`)
        .expect(401);

      expect(duringOutage.body.error).toBe('AUTHENTICATION_ERROR');
      expect(duringOutage.body.message).toBe(
        'Your session is invalid or has expired. Please sign in again',
      );
      expect(
        loggedLines(capturedLogs, 'event=auth_denied reason=revocation_check_unavailable').length,
      ).toBeGreaterThan(0);
    } finally {
      await redisContainer.start();
    }

    // Recovery without API restart: wait for the shared client to be ready again.
    const cache = app.get(CacheService);
    let recovered = false;
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      try {
        await cache.set('health:probe', 'ok', 5);
        recovered = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    expect(recovered).toBe(true);

    const afterRecovery = await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${survivingToken}`)
      .expect(200);
    expect(afterRecovery.body.email).toBe('outage-survivor@example.com');
  });
});
