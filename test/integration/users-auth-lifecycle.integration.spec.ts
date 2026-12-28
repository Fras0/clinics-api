import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  createIntegrationApp,
  destroyIntegrationApp,
  DEFAULT_TENANT_SLUG,
  type AppTestContext,
} from '../setup/nest-app';
import { PasswordHashService } from '../../src/modules/users/password-hash.service';

describe('Users & Auth Lifecycle (integration)', () => {
  jest.setTimeout(300_000);

  let ctx: AppTestContext;
  let prisma: PrismaClient;
  let superAdminToken: string;
  let tenantAId: string;
  let tenantAAdminId: string;
  let tenantAAdminToken: string;

  beforeAll(async () => {
    ctx = await createIntegrationApp();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: ctx.infra.postgres.getConnectionUri() }),
    });

    const hash = await new PasswordHashService().hash('SuperSecret#2026!');
    await prisma.user.create({
      data: {
        tenantId: null,
        email: 'super-lifecycle@platform.local',
        passwordHash: hash,
        role: 'SUPER_ADMIN',
        firstName: 'Platform',
        lastName: 'Admin',
        fullName: 'Platform Admin',
        status: 'ACTIVE',
      },
    });

    const loginRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'super-lifecycle@platform.local', password: 'SuperSecret#2026!' })
      .expect(200);
    superAdminToken = loginRes.body.tokens.accessToken as string;

    const created = await request(ctx.app.getHttpServer())
      .post('/api/v1/platform/tenants')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        slug: 'lifecycle-physio',
        name: 'Lifecycle Physio Clinic',
        admin: {
          email: 'admin@lifecycle.test',
          password: 'StrongPassword123!',
          firstName: 'Omar',
          lastName: 'Admin',
          phone: '+966500000100',
        },
      })
      .expect(201);

    tenantAId = created.body.tenant.id as string;
    tenantAAdminId = created.body.admin.id as string;

    const adminLogin = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'lifecycle-physio',
        email: 'admin@lifecycle.test',
        password: 'StrongPassword123!',
      })
      .expect(200);
    tenantAAdminToken = adminLogin.body.tokens.accessToken as string;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
    if (ctx) {
      await destroyIntegrationApp(ctx);
    }
  });

  it('returns enriched GET /auth/me and allows self-service PATCH /auth/me while rejecting privileged fields', async () => {
    const meRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .expect(200);

    expect(meRes.body).toMatchObject({
      id: tenantAAdminId,
      tenantId: tenantAId,
      tenant: { id: tenantAId, slug: 'lifecycle-physio', name: 'Lifecycle Physio Clinic' },
      email: 'admin@lifecycle.test',
      role: 'ADMIN',
      status: 'ACTIVE',
      mustChangePassword: false,
      profile: {
        firstName: 'Omar',
        lastName: 'Admin',
        fullName: 'Omar Admin',
        phone: '+966500000100',
        specialty: null,
      },
      assignedClinicIds: [],
    });

    const patchRes = await request(ctx.app.getHttpServer())
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .send({ firstName: 'Omar-Updated', phone: '+966500000999' })
      .expect(200);
    expect(patchRes.body.profile.fullName).toBe('Omar-Updated Admin');
    expect(patchRes.body.profile.phone).toBe('+966500000999');

    // Reject privileged fields via forbidNonWhitelisted
    await request(ctx.app.getHttpServer())
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .send({ role: 'SUPER_ADMIN' })
      .expect(400);
  });

  it('provisions staff with temporaryPassword + advisory mustChangePassword, changes password revoking all sessions, and supports admin/super-admin password reset', async () => {
    const staffRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .send({
        email: 'reception@lifecycle.test',
        role: 'RECEPTIONIST',
        firstName: 'Lina',
        lastName: 'Mansour',
        phone: '+966500000200',
      })
      .expect(201);

    expect(staffRes.body.mustChangePassword).toBe(true);
    expect(typeof staffRes.body.temporaryPassword).toBe('string');
    const receptionistId = staffRes.body.id as string;
    const tempPassword = staffRes.body.temporaryPassword as string;

    // Open two sessions
    const s1 = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'lifecycle-physio',
        email: 'reception@lifecycle.test',
        password: tempPassword,
      })
      .expect(200);
    const s2 = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'lifecycle-physio',
        email: 'reception@lifecycle.test',
        password: tempPassword,
      })
      .expect(200);

    // Advisory flag does NOT block GET /auth/me
    const meTemp = await request(ctx.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${s1.body.tokens.accessToken as string}`)
      .expect(200);
    expect(meTemp.body.mustChangePassword).toBe(true);

    // Change password from session 1 — both sessions immediately revoked & AuthSession deleted
    await request(ctx.app.getHttpServer())
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${s1.body.tokens.accessToken as string}`)
      .send({ currentPassword: tempPassword, newPassword: 'RotatedPassword#2026!' })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${s1.body.tokens.accessToken as string}`)
      .expect(401);
    await request(ctx.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${s2.body.tokens.accessToken as string}`)
      .expect(401);

    const remainingSessions = await prisma.authSession.count({
      where: { userId: receptionistId },
    });
    expect(remainingSessions).toBe(0);

    // Admin self-reset -> 400
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/users/${tenantAAdminId}/password-reset-token`)
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .expect(400);

    // Admin issues reset token for receptionist
    const resetIssued = await request(ctx.app.getHttpServer())
      .post(`/api/v1/users/${receptionistId}/password-reset-token`)
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .expect(201);
    const resetToken = resetIssued.body.resetToken as string;

    // Complete reset via public endpoint
    await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ resetToken, newPassword: 'RecoveredPassword#2026!' })
      .expect(200);

    // Replay reset token -> 400
    await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ resetToken, newPassword: 'AnotherPassword#2026!' })
      .expect(400);

    // SUPER_ADMIN issues reset token for tenant ADMIN; rejects non-ADMIN with 403
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/platform/tenants/${tenantAId}/admins/${receptionistId}/password-reset-token`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(403);

    const adminReset = await request(ctx.app.getHttpServer())
      .post(`/api/v1/platform/tenants/${tenantAId}/admins/${tenantAAdminId}/password-reset-token`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(201);
    expect(typeof adminReset.body.resetToken).toBe('string');

    // Admin self-suspend -> 400; suspend receptionist -> 200 and purges sessions
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/users/${tenantAAdminId}/status`)
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(400);

    const freshLogin = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'lifecycle-physio',
        email: 'reception@lifecycle.test',
        password: 'RecoveredPassword#2026!',
      })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/users/${receptionistId}/status`)
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${freshLogin.body.tokens.accessToken as string}`)
      .expect(401);

    const postSuspendSessions = await prisma.authSession.count({
      where: { userId: receptionistId },
    });
    expect(postSuspendSessions).toBe(0);

    // Directory listing & search within tenant
    const listRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/users?role=RECEPTIONIST&status=SUSPENDED&search=Lina')
      .set('Authorization', `Bearer ${tenantAAdminToken}`)
      .expect(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].id).toBe(receptionistId);

    // Unused variable guard
    expect(DEFAULT_TENANT_SLUG).toBe('default');
  });
});
