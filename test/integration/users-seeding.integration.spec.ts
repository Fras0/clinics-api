import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import { SeedConfigurationError, runSeed, type SeedConfig } from '../../prisma/seed';
import {
  startInfrastructure,
  stopInfrastructure,
  type InfrastructureHandles,
} from '../setup/containers';
import { applyMigrations } from '../setup/migrations';
import { DEFAULT_TENANT_ID } from '../setup/nest-app';

function newClient(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

const ADMIN_EMAIL = 'Admin@Clinics.LOCAL';
const ADMIN_EMAIL_LOWER = 'admin@clinics.local';

function baseConfig(overrides?: Partial<SeedConfig>): SeedConfig {
  return {
    nodeEnv: 'development',
    adminEmail: ADMIN_EMAIL,
    adminPassword: 'AdminPass1!',
    testAccountsPassword: 'TestPass1!!',
    ...overrides,
  };
}

describe('repeatable environment seeding (integration)', () => {
  jest.setTimeout(300_000);

  let infra: InfrastructureHandles;
  let databaseUrl: string;
  let client: PrismaClient;

  beforeAll(async () => {
    infra = await startInfrastructure();
    databaseUrl = infra.postgres.getConnectionUri();
    const migration = await applyMigrations(databaseUrl);
    expect(migration.code).toBe(0);
    client = newClient(databaseUrl);
  });

  afterAll(async () => {
    if (client) {
      await client.$disconnect();
    }
    if (infra) {
      await stopInfrastructure(infra);
    }
  });

  beforeEach(async () => {
    await client.appointmentEvent.deleteMany();
    await client.appointment.deleteMany();
    await client.doctorWorkingWindow.deleteMany();
    await client.doctorTimeOff.deleteMany();
    await client.receptionistClinicAssignment.deleteMany();
    await client.clinic.deleteMany();
    await client.patientProfile.deleteMany();
    await client.doctorProfile.deleteMany();
    await client.user.deleteMany();
  });

  it('seeds an administrator plus non-production test accounts on a fresh environment', async () => {
    const result = await runSeed(baseConfig(), client);

    // 4 accounts + sample clinic + doctor Monday window
    expect(result.created).toBe(6);
    expect(result.existing).toBe(0);
    expect(result.lines.filter((l) => l.endsWith('created'))).toHaveLength(6);

    const users = await client.user.findMany({
      include: { patientProfile: true, doctorProfile: true },
      orderBy: { email: 'asc' },
    });
    expect(users).toHaveLength(4);

    const admin = users.find((u) => u.email === ADMIN_EMAIL_LOWER)!;
    expect(admin.role).toBe('ADMIN');
    expect(admin.status).toBe('ACTIVE');
    expect(admin.passwordHash).toMatch(/^\$2[aby]\$\d{2}\$/);

    const doctor = users.find((u) => u.role === 'DOCTOR')!;
    expect(doctor.email).toBe('doctor@clinics.local');
    expect(doctor.doctorProfile?.specialty).toBeTruthy();

    const receptionist = users.find((u) => u.role === 'RECEPTIONIST')!;
    expect(receptionist.email).toBe('receptionist@clinics.local');

    const patient = users.find((u) => u.role === 'PATIENT')!;
    expect(patient.email).toBe('patient@clinics.local');
    expect(patient.patientProfile?.phone).toBeTruthy();

    const clinic = await client.clinic.findUnique({
      where: { tenantId_name: { tenantId: DEFAULT_TENANT_ID, name: 'Seed Maadi Physio Center' } },
    });
    expect(clinic?.timezone).toBe('Africa/Cairo');
    expect(
      await client.doctorWorkingWindow.count({
        where: { doctorId: doctor.id, clinicId: clinic!.id, weekday: 'MONDAY' },
      }),
    ).toBe(1);
  });

  it('is idempotent: the second run creates nothing and mutates nothing (FR-009, SC-003)', async () => {
    await runSeed(baseConfig(), client);
    const snapshot = await client.user.findMany({
      orderBy: { email: 'asc' },
      select: { email: true, updatedAt: true },
    });

    const second = await runSeed(baseConfig(), client);

    expect(second.created).toBe(0);
    expect(second.existing).toBe(6);
    expect(second.lines.every((l) => l.endsWith('exists'))).toBe(true);
    const after = await client.user.findMany({
      orderBy: { email: 'asc' },
      select: { email: true, updatedAt: true },
    });
    expect(after).toEqual(snapshot);
  });

  it('creates only the administrator in production mode (FR-010)', async () => {
    const result = await runSeed(baseConfig({ nodeEnv: 'production' }), client);
    expect(result.created).toBe(1);
    const roles = await client.user.findMany({ select: { role: true } });
    expect(roles).toHaveLength(1);
    expect(roles[0]?.role).toBe('ADMIN');
  });

  it('fails loudly before any write when administrator configuration is incomplete', async () => {
    await expect(runSeed(baseConfig({ adminEmail: '' }), client)).rejects.toThrow(
      SeedConfigurationError,
    );
    await expect(runSeed(baseConfig({ adminPassword: 'short' }), client)).rejects.toThrow(
      SeedConfigurationError,
    );
    expect(await client.user.count()).toBe(0);
  });
});
