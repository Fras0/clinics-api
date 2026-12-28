import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Role } from '@prisma/client';
import request from 'supertest';

import { CacheService } from '../../src/modules/redis/redis.service';
import { UsersService } from '../../src/modules/users/users.service';
import {
  DEFAULT_TENANT_ID,
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const LOGIN_URL = '/api/v1/auth/login';
const ME_URL = '/api/v1/auth/me';
const ADMIN_ONLY_URL = '/api/v1/demo/admin-only';

const PASSWORD = 'rbac-matrix-pass-1';

const FORBIDDEN_EN = 'You do not have permission to perform this action';
const FORBIDDEN_AR = 'لا تملك الإذن للقيام بهذا الإجراء';

const ROLE_EMAILS: Readonly<Record<Role, string>> = {
  SUPER_ADMIN: 'rbac-super-admin@example.com',
  ADMIN: 'rbac-admin@example.com',
  DOCTOR: 'rbac-doctor@example.com',
  RECEPTIONIST: 'rbac-receptionist@example.com',
  PATIENT: 'rbac-patient@example.com',
};

function profileFor(role: Role): { fullName: string; phone?: string; specialty?: string } {
  switch (role) {
    case 'PATIENT':
      return { fullName: 'Rbac Patient', phone: '+201234567890' };
    case 'DOCTOR':
      return { fullName: 'Rbac Doctor', specialty: 'Cardiology' };
    default:
      return { fullName: `Rbac ${role}` };
  }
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

/**
 * US2 (SC-002, Edge-Case precedence): a declared capability admits ONLY its
 * declared roles with a DISTINCT localized 403; every authenticated role still
 * reaches unrestricted routes; and an authentication failure (revoked
 * credential) answers 401 even where a role mismatch also applies.
 */
describe('auth RBAC — role-scoped authorization (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let client: PrismaClient;
  const tokens = new Map<Role, string>();

  async function provisionAndLogin(role: Role): Promise<void> {
    const users = app.get(UsersService);
    await users.provisionAccount({
      tenantId: role === 'SUPER_ADMIN' ? null : DEFAULT_TENANT_ID,
      email: ROLE_EMAILS[role],
      password: PASSWORD,
      role,
      profile: profileFor(role),
    });
    const response = await request(app.getHttpServer())
      .post(LOGIN_URL)
      .send({
        email: ROLE_EMAILS[role],
        password: PASSWORD,
        ...(role === 'SUPER_ADMIN' ? {} : { tenantSlug: DEFAULT_TENANT_SLUG }),
      })
      .expect(200);
    tokens.set(role, response.body.tokens.accessToken as string);
  }

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    for (const role of ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const) {
      await provisionAndLogin(role);
    }
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('admits ADMIN to the ADMIN-only capability', async () => {
    const adminToken = tokens.get('ADMIN') ?? '';

    const response = await request(app.getHttpServer())
      .get(ADMIN_ONLY_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body).toMatchObject({ ok: true, role: 'ADMIN' });
  });

  it.each(['DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const)(
    'answers %s with the distinct localized 403 envelope',
    async (role) => {
      const token = tokens.get(role) ?? '';

      const response = await request(app.getHttpServer())
        .get(ADMIN_ONLY_URL)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);

      expect(response.body.error).toBe('FORBIDDEN');
      expect(response.body.statusCode).toBe(403);
      expect(response.body.message).toBe(FORBIDDEN_EN);
      expect(Object.keys(response.body).sort()).toEqual(
        ['error', 'message', 'path', 'statusCode', 'timestamp'].sort(),
      );
    },
  );

  it('localizes the forbidden message per request locale (x-custom-lang: ar)', async () => {
    const patientToken = tokens.get('PATIENT') ?? '';

    const response = await request(app.getHttpServer())
      .get(ADMIN_ONLY_URL)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('x-custom-lang', 'ar')
      .expect(403);

    expect(response.body.error).toBe('FORBIDDEN');
    expect(response.body.message).toBe(FORBIDDEN_AR);
  });

  it('never discloses which roles were required in the forbidden body', async () => {
    for (const role of ['DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const) {
      const token = tokens.get(role) ?? '';
      const response = await request(app.getHttpServer())
        .get(ADMIN_ONLY_URL)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);

      expect(JSON.stringify(response.body)).not.toContain('ADMIN');
    }
  });

  it('keeps /auth/me reachable for ALL FOUR roles (default-open to authenticated)', async () => {
    for (const role of ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const) {
      const token = tokens.get(role) ?? '';
      const response = await request(app.getHttpServer())
        .get(ME_URL)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body.email).toBe(ROLE_EMAILS[role]);
    }
  });

  it('answers 401 — not 403 — when a role-mismatched credential is ALSO revoked', async () => {
    const patientToken = tokens.get('PATIENT') ?? '';
    const claims = decodeJwtPayload(patientToken);
    const jti = String(claims['jti']);
    const exp = Number(claims['exp']);
    const ttlSeconds = Math.max(Math.floor(exp - Date.now() / 1000), 1);

    const cache = app.get(CacheService);
    await cache.set(`auth:revoked:${jti}`, String(claims['sid']), ttlSeconds);

    const response = await request(app.getHttpServer())
      .get(ADMIN_ONLY_URL)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(401);

    expect(response.body.error).toBe('AUTHENTICATION_ERROR');
    expect(response.body.message).toBe(
      'Your session is invalid or has expired. Please sign in again',
    );
  });
});
