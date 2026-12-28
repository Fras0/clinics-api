import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  startInfrastructure,
  stopInfrastructure,
  type InfrastructureHandles,
} from '../setup/containers';
import { applyMigrations } from '../setup/migrations';
import { DEFAULT_TENANT_ID } from '../setup/nest-app';

/**
 * Schema-level single-occupancy guarantee (FR-012, FR-018): the partial unique
 * index, not application code, is the arbiter of who holds a doctor-instant.
 */
describe('scheduling schema — partial unique indexes (integration)', () => {
  jest.setTimeout(300_000);

  let infra: InfrastructureHandles;
  let client: PrismaClient;

  beforeAll(async () => {
    infra = await startInfrastructure();
    const url = infra.postgres.getConnectionUri();
    const migration = await applyMigrations(url);
    expect(migration.code).toBe(0);
    client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    if (infra) {
      await stopInfrastructure(infra);
    }
  });

  async function seedActors(): Promise<{
    tenantId: string;
    patientId: string;
    doctorId: string;
    bookedById: string;
    clinicId: string;
  }> {
    const patient = await client.user.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        email: `schema-patient-${Date.now()}@example.com`,
        passwordHash: 'x',
        role: 'PATIENT',
      },
    });
    const doctor = await client.user.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        email: `schema-doctor-${Date.now()}@example.com`,
        passwordHash: 'x',
        role: 'DOCTOR',
      },
    });
    const clinic = await client.clinic.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        name: `Schema Clinic ${Date.now()}`,
        addressLine: '1 Test St',
        phone: '+201000000099',
        timezone: 'Africa/Cairo',
        updatedAt: new Date(),
      },
    });
    return {
      tenantId: DEFAULT_TENANT_ID,
      patientId: patient.id,
      doctorId: doctor.id,
      bookedById: patient.id,
      clinicId: clinic.id,
    };
  }

  it('applies the migration and rejects two active appointments for the same doctor slot', async () => {
    const actors = await seedActors();
    const startsAt = new Date('2026-09-14T06:00:00.000Z');
    const endsAt = new Date('2026-09-14T06:30:00.000Z');

    await client.appointment.create({
      data: {
        ...actors,
        startsAt,
        endsAt,
        status: 'SCHEDULED',
        updatedAt: new Date(),
      },
    });

    await expect(
      client.appointment.create({
        data: {
          ...actors,
          patientId: (
            await client.user.create({
              data: {
                tenantId: DEFAULT_TENANT_ID,
                email: `schema-patient-b-${Date.now()}@example.com`,
                passwordHash: 'x',
                role: 'PATIENT',
              },
            })
          ).id,
          startsAt,
          endsAt,
          status: 'SCHEDULED',
          updatedAt: new Date(),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('frees the slot for a new insert after the active appointment is cancelled', async () => {
    const actors = await seedActors();
    const startsAt = new Date('2026-09-15T06:00:00.000Z');
    const endsAt = new Date('2026-09-15T06:30:00.000Z');

    const first = await client.appointment.create({
      data: {
        ...actors,
        startsAt,
        endsAt,
        status: 'SCHEDULED',
        updatedAt: new Date(),
      },
    });

    await client.appointment.update({
      where: { id: first.id },
      data: { status: 'CANCELLED', cancellationReason: 'freed for rebook' },
    });

    const second = await client.appointment.create({
      data: {
        ...actors,
        patientId: (
          await client.user.create({
            data: {
              tenantId: DEFAULT_TENANT_ID,
              email: `schema-patient-c-${Date.now()}@example.com`,
              passwordHash: 'x',
              role: 'PATIENT',
            },
          })
        ).id,
        startsAt,
        endsAt,
        status: 'SCHEDULED',
        updatedAt: new Date(),
      },
    });

    expect(second.id).not.toBe(first.id);
    expect(second.status).toBe('SCHEDULED');
  });
});
