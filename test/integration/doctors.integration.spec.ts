import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { PasswordHashService } from '../../src/modules/users/password-hash.service';

describe('Doctors Directory & Workload (integration)', () => {
  jest.setTimeout(300_000);

  let ctx: AppTestContext;
  let prisma: PrismaClient;
  let tenantId: string;
  let adminToken: string;
  let patientToken: string;
  let patientId: string;
  let clinicId: string;

  beforeAll(async () => {
    ctx = await createIntegrationApp();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: ctx.infra.postgres.getConnectionUri() }),
    });

    const hash = await new PasswordHashService().hash('SuperSecret#2026!');
    await prisma.user.create({
      data: {
        tenantId: null,
        email: 'super-doctors@platform.local',
        passwordHash: hash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    });
    const saLogin = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'super-doctors@platform.local', password: 'SuperSecret#2026!' })
      .expect(200);
    const superToken = saLogin.body.tokens.accessToken as string;

    const tenantRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/platform/tenants')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        slug: 'doctors-practice',
        name: 'Doctors Practice',
        admin: {
          email: 'admin@docpractice.test',
          password: 'StrongPassword123!',
          firstName: 'Practice',
          lastName: 'Admin',
        },
      })
      .expect(201);
    tenantId = tenantRes.body.tenant.id as string;

    const adminLogin = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'doctors-practice',
        email: 'admin@docpractice.test',
        password: 'StrongPassword123!',
      })
      .expect(200);
    adminToken = adminLogin.body.tokens.accessToken as string;

    const patReg = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        tenantSlug: 'doctors-practice',
        email: 'patient@docpractice.test',
        password: 'StrongPassword123!',
        fullName: 'Nadia Patient',
        phone: '+966500000444',
      })
      .expect(201);
    patientToken = patReg.body.tokens.accessToken as string;
    patientId = patReg.body.user.id as string;

    const clinicRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Main Rehab Branch',
        addressLine: '100 King Fahd Rd',
        phone: '+966500000555',
        timezone: 'Asia/Riyadh',
      })
      .expect(201);
    clinicId = clinicRes.body.id as string;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
    if (ctx) {
      await destroyIntegrationApp(ctx);
    }
  });

  it('supports CRUD, filters, batched workload counts, patient privacy omission, self-edit rules, and future-appointment deactivation guard', async () => {
    const createDoc = await request(ctx.app.getHttpServer())
      .post('/api/v1/doctors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'dr.khaled@docpractice.test',
        firstName: 'Khaled',
        lastName: 'Nasser',
        specialty: 'Sports Rehabilitation',
        phone: '+966500000600',
        bio: 'ACL & athletic recovery specialist.',
      })
      .expect(201);

    const doctorId = createDoc.body.id as string;
    const tempPassword = createDoc.body.temporaryPassword as string;
    expect(typeof tempPassword).toBe('string');

    // Add working window at clinic so clinicId filter matches
    await prisma.doctorWorkingWindow.create({
      data: {
        tenantId,
        doctorId,
        clinicId,
        weekday: 'MONDAY',
        startMinute: 540,
        endMinute: 780,
        slotMinutes: 30,
      },
    });

    // Insert a future SCHEDULED appointment in the current UTC week
    const futureStart = new Date(Date.now() + 3600_000);
    const futureEnd = new Date(futureStart.getTime() + 1800_000);
    const appt = await prisma.appointment.create({
      data: {
        tenantId,
        patientId,
        doctorId,
        clinicId,
        startsAt: futureStart,
        endsAt: futureEnd,
        status: 'SCHEDULED',
        bookedById: patientId,
      },
    });

    // Directory list with filters + workload metrics
    const listRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/doctors?search=Khaled&clinicId=${clinicId}&status=ACTIVE`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].assignedPatientsCount).toBe(1);
    expect(listRes.body.items[0].sessionsThisWeekCount).toBe(1);

    // Detail: ADMIN sees assignedPatients; PATIENT omits assignedPatients
    const adminDetail = await request(ctx.app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminDetail.body.assignedPatients).toHaveLength(1);
    expect(adminDetail.body.assignedPatients[0].patientId).toBe(patientId);

    const patientDetail = await request(ctx.app.getHttpServer())
      .get(`/api/v1/doctors/${doctorId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect(patientDetail.body.assignedPatients).toBeUndefined();

    // Doctor signs in and updates own bio/status=ON_LEAVE (allowed), tries specialty (403)
    const docLogin = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        tenantSlug: 'doctors-practice',
        email: 'dr.khaled@docpractice.test',
        password: tempPassword,
      })
      .expect(200);
    const docToken = docLogin.body.tokens.accessToken as string;

    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/doctors/${doctorId}`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ bio: 'Updated bio', status: 'ON_LEAVE' })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/doctors/${doctorId}`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ specialty: 'Neurology' })
      .expect(403);

    // DELETE blocked while future appointment is SCHEDULED -> 409
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/doctors/${doctorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    // Cancel future appointment, then DELETE succeeds and purges AuthSessions
    await prisma.appointment.update({
      where: { id: appt.id },
      data: { status: 'CANCELLED' },
    });

    const delRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/doctors/${doctorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(delRes.body).toEqual({ id: doctorId, accountStatus: 'SUSPENDED' });

    await request(ctx.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${docToken}`)
      .expect(401);

    const remainingSessions = await prisma.authSession.count({ where: { userId: doctorId } });
    expect(remainingSessions).toBe(0);
  });
});
