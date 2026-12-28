import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { PasswordHashService } from '../../src/modules/users/password-hash.service';

describe('Therapy Categories & Treatment Packages (integration)', () => {
  jest.setTimeout(300_000);

  let ctx: AppTestContext;
  let prisma: PrismaClient;
  let adminAToken: string;
  let adminBToken: string;
  let patientAToken: string;

  beforeAll(async () => {
    ctx = await createIntegrationApp();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: ctx.infra.postgres.getConnectionUri() }),
    });

    const hash = await new PasswordHashService().hash('SuperSecret#2026!');
    await prisma.user.create({
      data: {
        tenantId: null,
        email: 'super-catalog@platform.local',
        passwordHash: hash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    });
    const saLogin = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'super-catalog@platform.local', password: 'SuperSecret#2026!' })
      .expect(200);
    const superToken = saLogin.body.tokens.accessToken as string;

    for (const slug of ['cat-tenant-a', 'cat-tenant-b']) {
      await request(ctx.app.getHttpServer())
        .post('/api/v1/platform/tenants')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          slug,
          name: `Practice ${slug}`,
          admin: {
            email: 'admin@cat.test',
            password: 'StrongPassword123!',
            firstName: 'Admin',
            lastName: slug,
          },
        })
        .expect(201);
    }

    const loginA = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantSlug: 'cat-tenant-a', email: 'admin@cat.test', password: 'StrongPassword123!' })
      .expect(200);
    adminAToken = loginA.body.tokens.accessToken as string;

    const loginB = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantSlug: 'cat-tenant-b', email: 'admin@cat.test', password: 'StrongPassword123!' })
      .expect(200);
    adminBToken = loginB.body.tokens.accessToken as string;

    const patReg = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        tenantSlug: 'cat-tenant-a',
        email: 'patient@cat.test',
        password: 'StrongPassword123!',
        fullName: 'Cat Patient',
        phone: '+966500000333',
      })
      .expect(201);
    patientAToken = patReg.body.tokens.accessToken as string;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
    if (ctx) {
      await destroyIntegrationApp(ctx);
    }
  });

  it('supports Therapy Categories CRUD, per-tenant uniqueness, includeInactive RBAC, cross-tenant 404, and Arabic errors', async () => {
    const createdA = await request(ctx.app.getHttpServer())
      .post('/api/v1/therapy-categories')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        name: 'Orthopedic Rehabilitation',
        description: 'Post-operative and musculoskeletal recovery.',
        iconName: 'orthopedics',
      })
      .expect(201);
    expect(createdA.body.activePatientsCount).toBe(0);
    const catAId = createdA.body.id as string;

    // Duplicate in same tenant -> 409 (with Arabic message)
    const dupAr = await request(ctx.app.getHttpServer())
      .post('/api/v1/therapy-categories')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('x-custom-lang', 'ar')
      .send({
        name: 'Orthopedic Rehabilitation',
        description: 'Duplicate',
        iconName: 'orthopedics',
      })
      .expect(409);
    expect(dupAr.body.message).toContain('فئة علاج');

    // Same name in Tenant B succeeds
    await request(ctx.app.getHttpServer())
      .post('/api/v1/therapy-categories')
      .set('Authorization', `Bearer ${adminBToken}`)
      .send({
        name: 'Orthopedic Rehabilitation',
        description: 'Tenant B category',
        iconName: 'orthopedics',
      })
      .expect(201);

    // Cross-tenant PATCH -> 404
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/therapy-categories/${catAId}`)
      .set('Authorization', `Bearer ${adminBToken}`)
      .send({ isActive: false })
      .expect(404);

    // Deactivate in Tenant A -> hidden from patient even with includeInactive=true, visible to admin with includeInactive=true
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/therapy-categories/${catAId}`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ isActive: false })
      .expect(200);

    const patientList = await request(ctx.app.getHttpServer())
      .get('/api/v1/therapy-categories?includeInactive=true')
      .set('Authorization', `Bearer ${patientAToken}`)
      .expect(200);
    expect(patientList.body.items).toHaveLength(0);

    const adminList = await request(ctx.app.getHttpServer())
      .get('/api/v1/therapy-categories?includeInactive=true')
      .set('Authorization', `Bearer ${adminAToken}`)
      .expect(200);
    expect(adminList.body.items).toHaveLength(1);

    // Hard delete when unreferenced
    const deleted = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/therapy-categories/${catAId}`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .expect(200);
    expect(deleted.body).toEqual({ id: catAId, action: 'deleted' });
  });

  it('supports Treatment Packages CRUD, validation boundaries, per-tenant uniqueness, and cross-tenant 404', async () => {
    // Reject invalid sessions/cost/colorHex
    await request(ctx.app.getHttpServer())
      .post('/api/v1/treatment-packages')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        title: 'Invalid Package',
        sessions: 0,
        cost: -5,
        iconName: 'fitness_center',
        colorHex: 'not-hex',
        features: ['Test'],
      })
      .expect(400);

    const created = await request(ctx.app.getHttpServer())
      .post('/api/v1/treatment-packages')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        title: '10-Session Mobility Plan',
        sessions: 10,
        cost: 1800,
        iconName: 'fitness_center',
        colorHex: '#2A9D8F',
        features: ['Initial Evaluation', 'Manual Therapy'],
        isPopular: true,
      })
      .expect(201);
    expect(created.body.activePatientsCount).toBe(0);
    const pkgId = created.body.id as string;

    // Duplicate in same tenant -> 409
    await request(ctx.app.getHttpServer())
      .post('/api/v1/treatment-packages')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        title: '10-Session Mobility Plan',
        sessions: 5,
        cost: 900,
        iconName: 'fitness_center',
        colorHex: '#2A9D8F',
        features: ['Evaluation'],
      })
      .expect(409);

    // Cross-tenant delete -> 404
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/treatment-packages/${pkgId}`)
      .set('Authorization', `Bearer ${adminBToken}`)
      .expect(404);

    // Hard delete in Tenant A
    const del = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/treatment-packages/${pkgId}`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .expect(200);
    expect(del.body).toEqual({ id: pkgId, action: 'deleted' });
  });
});
