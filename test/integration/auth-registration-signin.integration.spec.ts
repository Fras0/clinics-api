import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';

import {
  DEFAULT_TENANT_ID,
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const REGISTER_URL = '/api/v1/auth/register';

const VALID_REGISTRATION = {
  tenantSlug: DEFAULT_TENANT_SLUG,
  email: 'Sara@Example.com',
  password: 'patient-pass-1',
  fullName: 'Sara Ahmed',
  phone: '+201234567890',
};

function withoutTimestamp(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null) {
    return {};
  }
  const copy = { ...(body as Record<string, unknown>) };
  delete copy['timestamp'];
  return copy;
}

describe('POST /auth/register — patient self-registration (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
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

  beforeEach(async () => {
    await client.renewalCredential.deleteMany();
    await client.authSession.deleteMany();
    await client.patientProfile.deleteMany();
    await client.doctorProfile.deleteMany();
    await client.user.deleteMany();
  });

  it('creates a PATIENT account and returns the session credential pair (201)', async () => {
    const response = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send(VALID_REGISTRATION)
      .expect(201);

    expect(response.body.user).toMatchObject({
      email: 'sara@example.com',
      role: 'PATIENT',
    });
    expect(typeof response.body.user.id).toBe('string');
    expect(response.body.tokens.accessToken).toBeTruthy();
    expect(response.body.tokens.renewalToken).toBeTruthy();

    const stored = await client.user.findUniqueOrThrow({
      where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email: 'sara@example.com' } },
      include: { patientProfile: true },
    });
    expect(stored.role).toBe('PATIENT');
    expect(stored.patientProfile?.fullName).toBe('Sara Ahmed');
  });

  it('rejects duplicate registration with an identical generic 409 regardless of email case', async () => {
    const first = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send(VALID_REGISTRATION)
      .expect(201);

    const duplicateUpper = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send({ ...VALID_REGISTRATION, email: 'SARA@EXAMPLE.COM' })
      .expect(409);

    const duplicateLower = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send({ ...VALID_REGISTRATION, email: 'sara@example.com' })
      .expect(409);

    expect(duplicateUpper.body.error).toBe('CONFLICT');
    expect(duplicateLower.body.error).toBe('CONFLICT');
    expect(duplicateUpper.statusCode).toBe(duplicateLower.statusCode);
    expect(withoutTimestamp(duplicateUpper.body)).toEqual(withoutTimestamp(duplicateLower.body));
    expect(duplicateUpper.body.message).toBe('An account with this email address already exists');
    expect(first.body.user.id).toBeDefined();
  });

  it('reports EVERY field violation with localized messages and persists nothing (400)', async () => {
    const response = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send({
        email: 'not-an-email',
        password: 'short',
        fullName: '',
      })
      .expect(400);

    expect(response.body.error).toBe('VALIDATION_ERROR');
    expect(Array.isArray(response.body.message)).toBe(true);
    const messages: string[] = response.body.message;
    expect(messages).toContain('Email address is not valid');
    expect(messages).toContain('Password must be at least 8 characters long');
    expect(messages).toContain('Full name is required');
    expect(messages).toContain('Phone number is required');

    const arabic = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .set('x-custom-lang', 'ar')
      .send({ email: 'not-an-email', password: 'short', fullName: '' })
      .expect(400);
    const arabicMessages: string[] = arabic.body.message;
    expect(arabicMessages).toContain('البريد الإلكتروني غير صالح');
    expect(arabicMessages).toContain('يجب أن تتكون كلمة المرور من 8 أحرف على الأقل');
    expect(arabicMessages).toContain('الاسم الكامل مطلوب');
    expect(arabicMessages).toContain('رقم الهاتف مطلوب');

    expect(await client.user.count()).toBe(0);
  });
});

describe('POST /auth/login + GET /auth/me — credential sign-in (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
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

  beforeEach(async () => {
    await client.renewalCredential.deleteMany();
    await client.authSession.deleteMany();
    await client.patientProfile.deleteMany();
    await client.doctorProfile.deleteMany();
    await client.user.deleteMany();
  });

  async function registerSara(): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(REGISTER_URL)
      .send(VALID_REGISTRATION)
      .expect(201);
    return response.body.user.id as string;
  }

  it('returns a fresh credential pair for valid credentials (case-insensitive email)', async () => {
    const userId = await registerSara();

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: 'patient-pass-1', tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(200);

    expect(response.body.user).toMatchObject({ id: userId, role: 'PATIENT' });
    expect(response.body.tokens.accessToken).toBeTruthy();
    expect(response.body.tokens.renewalToken).toBeTruthy();
    expect(response.body.tokens.renewalToken).not.toBe('');
  });

  it('answers unknown-email, wrong-password, and suspended with byte-identical 401 envelopes', async () => {
    await registerSara();

    const unknownEmail = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'ghost@example.com', password: 'whatever-pass', tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(401);

    const wrongPassword = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'Sara@Example.com', password: 'wrong-password', tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(401);

    await client.user.updateMany({ data: { status: 'SUSPENDED' } });
    const suspendedAccount = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: 'patient-pass-1', tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(401);

    expect(withoutTimestamp(unknownEmail.body)).toEqual(withoutTimestamp(wrongPassword.body));
    expect(withoutTimestamp(wrongPassword.body)).toEqual(withoutTimestamp(suspendedAccount.body));
    expect(unknownEmail.headers['content-type']).toBe(suspendedAccount.headers['content-type']);
    expect(unknownEmail.body.error).toBe('AUTHENTICATION_ERROR');
    expect(unknownEmail.body.message).toBe('Invalid email or password');
  });

  it('localizes the sign-in failure in Arabic via x-custom-lang', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('x-custom-lang', 'ar')
      .send({ email: 'ghost@example.com', password: 'whatever-pass', tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(401)
      .expect((res) => {
        expect(res.body.message).toBe('البريد الإلكتروني أو كلمة المرور غير صحيحة');
      });
  });

  it('exposes identity claims on /auth/me and rejects missing/garbage/tampered tokens', async () => {
    const userId = await registerSara();
    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: 'patient-pass-1', tenantSlug: DEFAULT_TENANT_SLUG })
      .expect(200);
    const accessToken: string = loginResponse.body.tokens.accessToken;

    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(me.body).toMatchObject({
      id: userId,
      email: 'sara@example.com',
      role: 'PATIENT',
    });
    expect(typeof me.body.sessionId).toBe('string');

    const [missing, garbage, tampered] = await Promise.all([
      request(app.getHttpServer()).get('/api/v1/auth/me').expect(401),
      request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not-a-jwt')
        .expect(401),
      request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken.slice(0, -2)}xx`)
        .expect(401),
    ]);

    for (const failure of [missing, garbage, tampered]) {
      expect(failure.body.error).toBe('AUTHENTICATION_ERROR');
      expect(failure.body.message).toBe(
        'Your session is invalid or has expired. Please sign in again',
      );
    }
    expect(withoutTimestamp(missing.body)).toEqual(withoutTimestamp(garbage.body));
    expect(withoutTimestamp(garbage.body)).toEqual(withoutTimestamp(tampered.body));
  });
});
