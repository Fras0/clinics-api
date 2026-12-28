import { PrismaClient, type Role } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import { PasswordHashService } from '../../src/modules/users/password-hash.service';
import {
  AccountSuspendedError,
  EmailTakenError,
  RoleInvalidError,
} from '../../src/modules/users/errors';
import { UsersService } from '../../src/modules/users/users.service';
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

const BASE_INPUT = {
  tenantId: DEFAULT_TENANT_ID,
  password: 'LongEnough1!',
} as const;

describe('account provisioning against PostgreSQL (integration)', () => {
  jest.setTimeout(300_000);

  let infra: InfrastructureHandles;
  let databaseUrl: string;
  let client: PrismaClient;
  let service: UsersService;

  beforeAll(async () => {
    infra = await startInfrastructure();
    databaseUrl = infra.postgres.getConnectionUri();
    const migration = await applyMigrations(databaseUrl);
    expect(migration.code).toBe(0);
    client = newClient(databaseUrl);
    service = new UsersService(client, new PasswordHashService());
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
    await client.user.deleteMany();
  });

  it.each([
    ['ADMIN', undefined],
    ['RECEPTIONIST', undefined],
    ['DOCTOR', { fullName: 'Doc Tor', specialty: 'Physiotherapy' }],
    ['PATIENT', { fullName: 'Pat Ient', phone: '+1234567890' }],
  ] as const)('provisions a %s account with the correct profile shape', async (role, profile) => {
    const email = `${role.toLowerCase()}@test.com`;
    const provisionInput = {
      ...BASE_INPUT,
      email,
      role: role as Role,
      ...(profile ? { profile } : {}),
    };
    await service.provisionAccount(provisionInput);

    const stored = await client.user.findUnique({
      where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email } },
      include: { patientProfile: true, doctorProfile: true },
    });
    expect(stored).not.toBeNull();
    expect(stored?.role).toBe(role);
    expect(stored?.status).toBe('ACTIVE');
    if (role === 'PATIENT') {
      expect(stored?.patientProfile).toMatchObject(profile!);
      expect(stored?.doctorProfile).toBeNull();
    } else if (role === 'DOCTOR') {
      expect(stored?.doctorProfile).toMatchObject(profile!);
      expect(stored?.patientProfile).toBeNull();
    } else {
      expect(stored?.patientProfile).toBeNull();
      expect(stored?.doctorProfile).toBeNull();
    }
  });

  it('rejects unsupported roles without creating rows', async () => {
    await expect(
      service.provisionAccount({
        ...BASE_INPUT,
        email: 'bad@test.com',
        role: 'SUPERUSER' as unknown as Role,
        profile: { fullName: 'Bad Role' },
      }),
    ).rejects.toThrow(RoleInvalidError);
    expect(await client.user.count()).toBe(0);
  });

  it('arbitrates concurrent duplicate emails at the database level', async () => {
    const attempt = (email: string) =>
      service.provisionAccount({
        ...BASE_INPUT,
        email,
        role: 'PATIENT',
        profile: { fullName: 'Race Test', phone: '+1234567890' },
      });

    const results = await Promise.allSettled([attempt('Race@Test.com'), attempt('race@test.com')]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(EmailTakenError);
    expect(await client.user.count()).toBe(1);

    await expect(attempt('RACE@TEST.COM')).rejects.toBeInstanceOf(EmailTakenError);
    expect(await client.user.count()).toBe(1);
  });

  it('treats SUSPENDED accounts as unusable (FR-014)', async () => {
    await service.provisionAccount({
      ...BASE_INPUT,
      email: 'suspended@test.com',
      role: 'PATIENT',
      profile: { fullName: 'Sus Pended', phone: '+1234567890' },
    });
    await client.user.update({
      where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email: 'suspended@test.com' } },
      data: { status: 'SUSPENDED' },
    });
    const stored = await client.user.findUniqueOrThrow({
      where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email: 'suspended@test.com' } },
    });
    expect(() => service.requireActiveForVerification(stored.status)).toThrow(
      AccountSuspendedError,
    );
  });
});
