import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

import {
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const LOGIN_URL = '/api/v1/auth/login';
const RENEW_URL = '/api/v1/auth/renew';

const VALID_REGISTRATION = {
  tenantSlug: DEFAULT_TENANT_SLUG,
  email: 'Sara@Example.com',
  password: 'patient-pass-1',
  fullName: 'Sara Ahmed',
  phone: '+201234567890',
};

const GENERIC_FAILURE = 'Your session could not be renewed. Please sign in again';

function withoutTimestamp(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null) {
    return {};
  }
  const copy = { ...(body as Record<string, unknown>) };
  delete copy['timestamp'];
  return copy;
}

interface LoginOutcome {
  accessToken: string;
  renewalToken: string;
}

async function signIn(app: INestApplication): Promise<LoginOutcome> {
  const response = await request(app.getHttpServer())
    .post(LOGIN_URL)
    .send({
      email: VALID_REGISTRATION.email,
      password: VALID_REGISTRATION.password,
      tenantSlug: DEFAULT_TENANT_SLUG,
    })
    .expect(200);
  return response.body.tokens;
}

interface DecodedAccessToken {
  sid: string;
  jti: string;
}

function decodeAccessToken(token: string): DecodedAccessToken {
  const segments = token.split('.');
  const payload = segments.length > 1 ? segments[1] : undefined;
  if (payload === undefined) {
    throw new Error('Test setup error: token has no payload segment');
  }
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as DecodedAccessToken;
}

describe('POST /auth/renew — rotation, replay defense (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  let warnSpy: jest.SpyInstance;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const loggerModule = await import('@nestjs/common');
    warnSpy = jest.spyOn(loggerModule.Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterAll(async () => {
    warnSpy.mockRestore();
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  beforeEach(async () => {
    await client.renewalCredential.deleteMany();
    await client.authSession.deleteMany();
    await client.patientProfile.deleteMany();
    await client.doctorProfile.deleteMany();
    await client.user.deleteMany();

    await request(app.getHttpServer()).post('/api/v1/auth/register').send(VALID_REGISTRATION);
  });

  it('rotates an unused renewal credential into a fresh pair on the same lineage', async () => {
    const first = await signIn(app);

    const renewed = await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: first.renewalToken })
      .expect(200);

    expect(renewed.body.accessToken).toBeTruthy();
    expect(renewed.body.renewalToken).toBeTruthy();
    expect(renewed.body.renewalToken).not.toBe(first.renewalToken);

    const decodedFirst = decodeAccessToken(first.accessToken);
    const decodedRenewed = decodeAccessToken(renewed.body.accessToken);
    expect(decodedRenewed.sid).toBe(decodedFirst.sid);
    expect(decodedRenewed.jti).not.toBe(decodedFirst.jti);

    const lineageRecords = await client.renewalCredential.findMany({
      where: { sessionId: decodedFirst.sid },
      orderBy: { issuedAt: 'asc' },
    });
    expect(lineageRecords).toHaveLength(2);
    expect(lineageRecords[0]?.status).toBe('ROTATED');
    expect(lineageRecords[0]?.consumedAt).not.toBeNull();
    expect(lineageRecords[0]?.supersededById).toBe(lineageRecords[1]?.id);
    expect(lineageRecords[1]?.status).toBe('ACTIVE');
  });

  it('replaying a consumed credential revokes the WHOLE lineage; new sign-in still works', async () => {
    const first = await signIn(app);

    const replacement = await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: first.renewalToken })
      .expect(200);

    await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: first.renewalToken })
      .expect(401)
      .expect((res) => {
        expect(res.body.error).toBe('AUTHENTICATION_ERROR');
        expect(res.body.message).toBe(GENERIC_FAILURE);
      });

    await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: replacement.body.renewalToken })
      .expect(401)
      .expect((res) => {
        expect(res.body.message).toBe(GENERIC_FAILURE);
      });

    expect(
      warnSpy.mock.calls.some(([entry]) => String(entry).includes('auth.replay_detected')),
    ).toBe(true);

    await request(app.getHttpServer())
      .post(LOGIN_URL)
      .send({ email: VALID_REGISTRATION.email, password: VALID_REGISTRATION.password })
      .expect(200);
  });

  it('answers tampered and expired proofs with the identical generic failure', async () => {
    const shortTtlAppRef = await createIntegrationApp({ AUTH_RENEWAL_TTL_SECONDS: '2' });
    try {
      await applyMigrations(shortTtlAppRef.infra.postgres.getConnectionUri());
      await request(shortTtlAppRef.app.getHttpServer())
        .post('/api/v1/auth/register')
        .send(VALID_REGISTRATION);
      const expiredLogin = await request(shortTtlAppRef.app.getHttpServer())
        .post(LOGIN_URL)
        .send({ email: VALID_REGISTRATION.email, password: VALID_REGISTRATION.password })
        .expect(200);

      const mainLogin = await signIn(app);
      const tampered = await request(app.getHttpServer())
        .post(RENEW_URL)
        .send({ renewalToken: `${mainLogin.renewalToken}xx` })
        .expect(401);

      await new Promise((resolve) => setTimeout(resolve, 3000));
      const expired = await request(shortTtlAppRef.app.getHttpServer())
        .post(RENEW_URL)
        .send({ renewalToken: expiredLogin.body.tokens.renewalToken })
        .expect(401);

      expect(withoutTimestamp(tampered.body)).toEqual(withoutTimestamp(expired.body));
      expect(expired.body.message).toBe(GENERIC_FAILURE);
    } finally {
      await destroyIntegrationApp(shortTtlAppRef);
    }
  });
});
