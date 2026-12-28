import { INestApplication, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

import { REDIS_CLIENT } from '../../src/modules/redis/redis.service';
import { REVOCATION_KEY_PREFIX } from '../../src/modules/auth/revocation-registry.service';
import {
  DEFAULT_TENANT_SLUG,
  bootAppAgainst,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const REGISTER_URL = '/api/v1/auth/register';
const LOGIN_URL = '/api/v1/auth/login';
const ME_URL = '/api/v1/auth/me';
const SIGNOUT_URL = '/api/v1/auth/signout';

const PASSWORD = 'signout-pass-1';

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

/** The rejection contract is uniform in status/category/message; path+timestamp legitimately vary per request. */
function stableRejection(body: unknown): Record<string, unknown> {
  const copy = withoutTimestamp(body);
  delete copy['path'];
  return copy;
}

function loggedLines(captured: CapturedLog[], fragment: string): string[] {
  return captured.filter((entry) => entry.message.includes(fragment)).map((e) => e.message);
}

/**
 * US3 (FR-005/006, SC-003/SC-004): POST /auth/signout blocklists ONLY the
 * presented access credential — effective immediately (< 1 s), surviving API
 * restarts against the same Redis until natural expiry. Double sign-out and
 * every later replay answer the standard uniform 401.
 */
describe('auth signout — immediate revocation (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let capturedLogs: CapturedLog[];

  async function register(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send({
        tenantSlug: DEFAULT_TENANT_SLUG,
        email,
        password: PASSWORD,
        fullName: 'Sign Out Tester',
        phone: '+201234567892',
      })
      .expect(201);
    return response.body.tokens.accessToken as string;
  }

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(LOGIN_URL)
      .send({ email, password: PASSWORD, tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(200);
    return response.body.tokens.accessToken as string;
  }

  beforeAll(async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      capturedLogs.push({ level: 'log', message: String(message) });
      return undefined as never;
    });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      capturedLogs.push({ level: 'warn', message: String(message) });
      return undefined as never;
    });
    void logSpy;
    void warnSpy;
    capturedLogs = [];

    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    await register('signout-happy@example.com');
    await register('signout-restart@example.com');
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  beforeEach(() => {
    capturedLogs.length = 0;
  });

  it('blocklists the presented credential instantly; replay and double-signout get the uniform 401', async () => {
    const accessToken = await login('signout-happy@example.com');
    const claims = decodeJwtPayload(accessToken);
    const jti = String(claims['jti']);
    const sessionId = String(claims['sid']);
    const remainingValidity = Math.floor(Number(claims['exp']) - Date.now() / 1000);
    expect(remainingValidity).toBeGreaterThan(0);

    // Pre-flight: credential is live before sign-out.
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    const signedOutAt = Date.now();
    const signOut = await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(signOut.body).toEqual({ signedOut: true });

    // Effectiveness well under FR-005's 1 s budget: the whole sign-out →
    // replay cycle completes inside one second.
    const noCredential = await request(app.getHttpServer()).get(ME_URL).expect(401);
    const replay = await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
    expect(Date.now() - signedOutAt).toBeLessThan(1000);
    expect(withoutTimestamp(replay.body)).toEqual(withoutTimestamp(noCredential.body));
    expect(replay.body.error).toBe('AUTHENTICATION_ERROR');

    // US3 scenario 3: double sign-out answers the SAME standard 401.
    const secondSignOut = await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
    expect(secondSignOut.body.error).toBe('AUTHENTICATION_ERROR');
    expect(stableRejection(secondSignOut.body)).toEqual(stableRejection(noCredential.body));

    // SC-007 security-event trail:
    const revokedLines = loggedLines(capturedLogs, 'event=session_revoked');
    expect(revokedLines.length).toBeGreaterThan(0);
    const line = revokedLines[0] ?? '';
    expect(line).toContain(`userId=${String(claims['sub'])}`);
    expect(line).toContain(`sessionId=${sessionId}`);
    expect(line).toContain(`credentialId=${jti}`);
    const ttlMatch = /ttlSeconds=(\d+)/.exec(line);
    expect(ttlMatch).not.toBeNull();
    const loggedTtl = Number(ttlMatch?.[1]);
    expect(loggedTtl).toBeGreaterThanOrEqual(1);
    expect(loggedTtl).toBeLessThanOrEqual(Math.max(remainingValidity, 1));

    expect(loggedLines(capturedLogs, 'event=auth_denied reason=revoked').length).toBeGreaterThan(0);

    // Entry TTL bounded by natural expiry and auto-purgeable:
    const redis = app.get(REDIS_CLIENT);
    const keyTtl = await redis.ttl(`${REVOCATION_KEY_PREFIX}:${jti}`);
    expect(keyTtl).toBeGreaterThanOrEqual(1);
    expect(keyTtl).toBeLessThanOrEqual(Math.max(remainingValidity, 1));
  });

  it('keeps the revocation effective for a NEW service instance against the SAME stores', async () => {
    const accessToken = await login('signout-restart@example.com');
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    // "Restart": independent AppModule instance, same PostgreSQL + Redis.
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const restarted = await bootAppAgainst(appRef.infra);
    try {
      await request(restarted.getHttpServer())
        .get(ME_URL)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401)
        .expect((response) => {
          expect(response.body.error).toBe('AUTHENTICATION_ERROR');
        });
    } finally {
      await restarted.close();
    }
  });
});
