import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import {
  DEFAULT_TENANT_SLUG,
  bootAppAgainst,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

const LOGIN_URL = '/api/v1/auth/login';
const REGISTER_URL = '/api/v1/auth/register';
const ME_URL = '/api/v1/auth/me';
const SIGNOUT_URL = '/api/v1/auth/signout';
const RENEW_URL = '/api/v1/auth/renew';
const PASSWORD = 'lineage-pass-1';

interface TokenPair {
  accessToken: string;
  renewalToken: string;
}

describe('auth sign-out ends the session lineage (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;

  async function register(email: string): Promise<void> {
    await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send({
        tenantSlug: DEFAULT_TENANT_SLUG,
        email,
        password: PASSWORD,
        fullName: 'Lineage Tester',
        phone: '+201234567893',
      })
      .expect(201);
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
    await register('lineage-a@example.com');
    await register('lineage-b@example.com');
    await register('lineage-restart@example.com');
  });

  afterAll(async () => {
    await destroyIntegrationApp(appRef);
  });

  it('refuses the presented access token after sign-out', async () => {
    const tokens = await login('lineage-a@example.com');
    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200)
      .expect({ signedOut: true });

    const denied = await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(401);
    expect(denied.body.error).toBe('AUTHENTICATION_ERROR');
  });

  it('refuses an earlier access token from the same session after renewal and sign-out', async () => {
    const first = await login('lineage-a@example.com');
    const renewed = await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: first.renewalToken })
      .expect(200);
    const newestAccess = renewed.body.accessToken as string;

    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${newestAccess}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${first.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${newestAccess}`)
      .expect(401);
  });

  it('refuses renewal with the signed-out session renewal token', async () => {
    const tokens = await login('lineage-a@example.com');
    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200);

    const denied = await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: tokens.renewalToken })
      .expect(401);
    expect(denied.body.error).toBe('AUTHENTICATION_ERROR');
    expect(denied.body.tokens).toBeUndefined();
  });

  it('leaves a second independent session of the same account usable', async () => {
    const sessionOne = await login('lineage-b@example.com');
    const sessionTwo = await login('lineage-b@example.com');

    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${sessionOne.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${sessionOne.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .get(ME_URL)
      .set('Authorization', `Bearer ${sessionTwo.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(RENEW_URL)
      .send({ renewalToken: sessionTwo.renewalToken })
      .expect(200);
  });

  it('keeps revoked access and renewal credentials refused after process restart', async () => {
    const tokens = await login('lineage-restart@example.com');
    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200);

    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const restarted = await bootAppAgainst(appRef.infra);
    try {
      await request(restarted.getHttpServer())
        .get(ME_URL)
        .set('Authorization', `Bearer ${tokens.accessToken}`)
        .expect(401);
      await request(restarted.getHttpServer())
        .post(RENEW_URL)
        .send({ renewalToken: tokens.renewalToken })
        .expect(401);
    } finally {
      await restarted.close();
    }
  });

  it('refuses sign-out with an already-invalid credential', async () => {
    const tokens = await login('lineage-a@example.com');
    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(SIGNOUT_URL)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(401);
  });
});
