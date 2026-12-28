import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import jwt from 'jsonwebtoken';
import request from 'supertest';

import {
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

const REGISTER_URL = '/api/v1/auth/register';
const LOGIN_URL = '/api/v1/auth/login';
const ME_URL = '/api/v1/auth/me';
const RENEW_URL = '/api/v1/auth/renew';
const PASSWORD = 'suspend-pass-1';
const ACCESS_SECRET = 'integration-test-access-secret-0123456789abcdef';

interface TokenPair {
  accessToken: string;
  renewalToken: string;
}

describe('suspended or missing accounts cannot keep a session (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;

  async function register(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send({
        tenantSlug: DEFAULT_TENANT_SLUG,
        email,
        password: PASSWORD,
        fullName: 'Suspend Tester',
        phone: '+201234567894',
      })
      .expect(201);
    return response.body.user.id as string;
  }

  async function login(email: string): Promise<TokenPair> {
    const response = await request(app.getHttpServer())
      .post(LOGIN_URL)
      .send({ email, password: PASSWORD, tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(200);
    return {
      accessToken: response.body.tokens.accessToken as string,
      renewalToken: response.body.tokens.renewalToken as string,
    };
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('refuses a still-unexpired access token and renewal after the account is suspended', async () => {
    const userId = await register('suspend-live@example.com');
    const tokens = await login('suspend-live@example.com');
    await client.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });

    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(401);
    const renew = await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: tokens.renewalToken })
      .expect(401);
    expect(renew.body.error).toBe('AUTHENTICATION_ERROR');
  });

  it('refuses a missing user, a role change, and credentials issued before reactivation', async () => {
    const missingId = await register('suspend-missing@example.com');
    const missingTokens = await login('suspend-missing@example.com');
    await client.user.delete({ where: { id: missingId } });
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${missingTokens.accessToken}`)
      .expect(401);

    const roleId = await register('suspend-role@example.com');
    const roleTokens = await login('suspend-role@example.com');
    await client.user.update({ where: { id: roleId }, data: { role: 'DOCTOR' } });
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${roleTokens.accessToken}`)
      .expect(401);

    const revivedId = await register('suspend-revive@example.com');
    const revivedTokens = await login('suspend-revive@example.com');
    await client.user.update({ where: { id: revivedId }, data: { status: 'SUSPENDED' } });
    await client.user.update({ where: { id: revivedId }, data: { status: 'ACTIVE' } });
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${revivedTokens.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: revivedTokens.renewalToken })
      .expect(401);
  });

  it('keeps credentials dead when suspend and reactivate happen with no request in between', async () => {
    const userId = await register('suspend-silent@example.com');
    const tokens = await login('suspend-silent@example.com');
    await client.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
    await client.user.update({ where: { id: userId }, data: { status: 'ACTIVE' } });

    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: tokens.renewalToken })
      .expect(401);
  });

  it('refuses both sessions of a suspended user and still allows an unsuspended session', async () => {
    const suspendedId = await register('suspend-two@example.com');
    const first = await login('suspend-two@example.com');
    const second = await login('suspend-two@example.com');
    await register('suspend-ok@example.com');
    const active = await login('suspend-ok@example.com');

    await client.user.update({ where: { id: suspendedId }, data: { status: 'SUSPENDED' } });

    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${first.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: second.renewalToken })
      .expect(401);
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${active.accessToken}`)
      .expect(200);
  });

  it('still refuses sign-in of a suspended account and rejects a non-HS256 access token', async () => {
    const userId = await register('suspend-login@example.com');
    await client.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
    await request(app.getHttpServer())
      .post(LOGIN_URL)
      .send({ email: 'suspend-login@example.com', password: PASSWORD })
      .expect(401);

    await register('suspend-alg@example.com');
    const tokens = await login('suspend-alg@example.com');
    const payload = JSON.parse(
      Buffer.from(tokens.accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    const forged = jwt.sign(
      {
        sub: payload['sub'],
        role: payload['role'],
        sid: payload['sid'],
        jti: payload['jti'],
      },
      ACCESS_SECRET,
      { algorithm: 'HS384', expiresIn: 900 },
    );
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${forged}`)
      .expect(401);
  });
});
