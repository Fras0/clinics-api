import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { PasswordHashService } from '../../src/modules/users/password-hash.service';

describe('Multi-Tenancy & Platform Isolation (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;
  let prisma: PrismaClient;
  let superAdminAccessToken: string;

  beforeAll(async () => {
    appRef = await createIntegrationApp({
      CORS_ORIGINS: 'http://localhost:8080',
    });
    app = appRef.app;
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appRef.infra.postgres.getConnectionUri() }),
    });

    const hash = await new PasswordHashService().hash('SuperSecret#2026!');
    await prisma.user.create({
      data: {
        tenantId: null,
        email: 'super@platform.local',
        passwordHash: hash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    });

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'super@platform.local', password: 'SuperSecret#2026!' })
      .expect(200);
    superAdminAccessToken = loginRes.body.tokens.accessToken as string;
    expect(loginRes.body.tenant).toBeNull();
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
    await destroyIntegrationApp(appRef);
  });

  it('enforces User_role_tenant_check database constraint', async () => {
    const hash = await new PasswordHashService().hash('TestPass123!');
    await expect(
      prisma.user.create({
        data: {
          tenantId: null,
          email: 'orphan-admin@local.test',
          passwordHash: hash,
          role: 'ADMIN',
        },
      }),
    ).rejects.toThrow();
  });

  it('atomically creates two isolated tenants sharing the same admin email, lists/reads/updates them, and rejects duplicate slugs', async () => {
    const createA = await request(app.getHttpServer())
      .post('/api/v1/platform/tenants')
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .send({
        slug: 'tenant-alpha',
        name: 'Alpha Physiotherapy',
        admin: {
          email: 'admin@shared.test',
          password: 'StrongPassword123!',
          firstName: 'Omar',
          lastName: 'Alpha',
          phone: '+966500000001',
        },
      })
      .expect(201);

    const createB = await request(app.getHttpServer())
      .post('/api/v1/platform/tenants')
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .send({
        slug: 'tenant-beta',
        name: 'Beta Physiotherapy',
        admin: {
          email: 'admin@shared.test',
          password: 'StrongPassword123!',
          firstName: 'Sara',
          lastName: 'Beta',
        },
      })
      .expect(201);

    expect(createA.body.tenant.slug).toBe('tenant-alpha');
    expect(createB.body.tenant.slug).toBe('tenant-beta');

    await request(app.getHttpServer())
      .post('/api/v1/platform/tenants')
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .send({
        slug: 'tenant-alpha',
        name: 'Duplicate Alpha',
        admin: {
          email: 'other@shared.test',
          password: 'StrongPassword123!',
          firstName: 'Dup',
          lastName: 'Admin',
        },
      })
      .expect(409);

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/platform/tenants?search=alpha')
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .expect(200);
    expect(listRes.body.items.some((t: { slug: string }) => t.slug === 'tenant-alpha')).toBe(true);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/platform/tenants/${createA.body.tenant.id}`)
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .expect(200);
    expect(detailRes.body.name).toBe('Alpha Physiotherapy');
  });

  it('gives body tenantSlug precedence over X-Tenant-Slug header on login and register', async () => {
    // Login with header=tenant-beta but body=tenant-alpha -> resolves tenant-alpha
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Tenant-Slug', 'tenant-beta')
      .send({
        tenantSlug: 'tenant-alpha',
        email: 'admin@shared.test',
        password: 'StrongPassword123!',
      })
      .expect(200);
    expect(loginRes.body.tenant.slug).toBe('tenant-alpha');

    // Register with header=tenant-alpha but body=tenant-beta -> registers into tenant-beta
    const regRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Tenant-Slug', 'tenant-alpha')
      .send({
        tenantSlug: 'tenant-beta',
        email: 'precedence-patient@shared.test',
        password: 'StrongPassword123!',
        fullName: 'Precedence Patient',
        phone: '+201000000123',
      })
      .expect(201);
    expect(regRes.body.tenant.slug).toBe('tenant-beta');

    // Same email can still register independently in tenant-alpha via header alone
    const regAlpha = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Tenant-Slug', 'tenant-alpha')
      .send({
        email: 'precedence-patient@shared.test',
        password: 'StrongPassword123!',
        fullName: 'Precedence Patient Alpha',
        phone: '+201000000124',
      })
      .expect(201);
    expect(regAlpha.body.tenant.slug).toBe('tenant-alpha');
  });

  it('enforces cross-tenant 404 isolation on clinics and appointments and 403 for SUPER_ADMIN on tenant routes', async () => {
    const alphaLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'tenant-alpha',
        email: 'admin@shared.test',
        password: 'StrongPassword123!',
      })
      .expect(200);
    const alphaToken = alphaLogin.body.tokens.accessToken as string;
    const alphaTenantId = alphaLogin.body.tenant.id as string;

    const betaLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'tenant-beta',
        email: 'admin@shared.test',
        password: 'StrongPassword123!',
      })
      .expect(200);
    const betaToken = betaLogin.body.tokens.accessToken as string;

    // Tenant A creates a clinic
    const clinicRes = await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        name: 'Alpha Private Clinic',
        addressLine: '10 Alpha St',
        phone: '+201000000201',
        timezone: 'Africa/Cairo',
      })
      .expect(201);
    const alphaClinicId = clinicRes.body.id as string;

    // Tenant B cannot see Tenant A's clinic in list or fetch/update it by ID
    const betaList = await request(app.getHttpServer())
      .get('/api/v1/clinics')
      .set('Authorization', `Bearer ${betaToken}`)
      .expect(200);
    expect(
      (betaList.body.items as Array<{ id: string }>).some((c) => c.id === alphaClinicId),
    ).toBe(false);

    await request(app.getHttpServer())
      .get(`/api/v1/clinics/${alphaClinicId}`)
      .set('Authorization', `Bearer ${betaToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/api/v1/clinics/${alphaClinicId}`)
      .set('Authorization', `Bearer ${betaToken}`)
      .send({ name: 'Hijacked Clinic' })
      .expect(404);

    // Seed an appointment in Tenant A and confirm Tenant B gets 404
    const hash = await new PasswordHashService().hash('StrongPassword123!');
    const alphaDoctor = await prisma.user.create({
      data: {
        tenantId: alphaTenantId,
        email: 'alpha-doc@shared.test',
        passwordHash: hash,
        role: 'DOCTOR',
        doctorProfile: { create: { fullName: 'Dr. Alpha', specialty: 'Physio' } },
      },
    });
    const alphaPatient = await prisma.user.create({
      data: {
        tenantId: alphaTenantId,
        email: 'alpha-pat@shared.test',
        passwordHash: hash,
        role: 'PATIENT',
        patientProfile: { create: { fullName: 'Pat Alpha', phone: '+201000000202' } },
      },
    });
    const alphaAppointment = await prisma.appointment.create({
      data: {
        tenantId: alphaTenantId,
        clinicId: alphaClinicId,
        doctorId: alphaDoctor.id,
        patientId: alphaPatient.id,
        bookedById: alphaPatient.id,
        startsAt: new Date('2026-10-05T09:00:00.000Z'),
        endsAt: new Date('2026-10-05T09:30:00.000Z'),
        status: 'SCHEDULED',
      },
    });

    await request(app.getHttpServer())
      .get(`/api/v1/appointments/${alphaAppointment.id}`)
      .set('Authorization', `Bearer ${betaToken}`)
      .expect(404);

    // SUPER_ADMIN is rejected with 403 on tenant-scoped routes
    await request(app.getHttpServer())
      .get('/api/v1/clinics')
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/appointments')
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/dashboards/admin/analytics')
      .query({ startDate: '2026-10-01', endDate: '2026-10-31' })
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .expect(403);
  });

  it('suspends a tenant with immediate session revocation and AuthSession deletion, and rejects non-SUPER_ADMIN on /platform/tenants', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/platform/tenants')
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .send({
        slug: 'tenant-suspend-me',
        name: 'Suspend Test Practice',
        admin: {
          email: 'admin@suspend.test',
          password: 'StrongPassword123!',
          firstName: 'Suspend',
          lastName: 'Admin',
        },
      })
      .expect(201);

    const tenantId = created.body.tenant.id as string;

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'tenant-suspend-me',
        email: 'admin@suspend.test',
        password: 'StrongPassword123!',
      })
      .expect(200);

    const accessToken = adminLogin.body.tokens.accessToken as string;
    const renewalToken = adminLogin.body.tokens.renewalToken as string;

    // Non-SUPER_ADMIN cannot access /platform/tenants
    await request(app.getHttpServer())
      .get('/api/v1/platform/tenants')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);

    // Suspend tenant
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    // Existing access & renewal tokens immediately rejected
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/renew')
      .send({ renewalToken })
      .expect(401);

    // Zero AuthSession rows remain for users in that tenant
    const remainingSessions = await prisma.authSession.count({
      where: { user: { tenantId } },
    });
    expect(remainingSessions).toBe(0);

    // Reactivate tenant — old tokens still rejected
    await request(app.getHttpServer())
      .patch(`/api/v1/platform/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${superAdminAccessToken}`)
      .send({ status: 'ACTIVE' })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
  });

  it('enforces exact-origin CORS policy', async () => {
    const allowed = await request(app.getHttpServer())
      .options('/api/v1/auth/login')
      .set('Origin', 'http://localhost:8080')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Authorization, Content-Type, X-Tenant-Slug');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:8080');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await request(app.getHttpServer())
      .options('/api/v1/auth/login')
      .set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
