import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import { PasswordHashService } from '../../src/modules/users/password-hash.service';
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

describe('stored credential material over real rows (integration)', () => {
  jest.setTimeout(300_000);

  let infra: InfrastructureHandles;
  let databaseUrl: string;
  let client: PrismaClient;
  let service: UsersService;
  let hasher: PasswordHashService;

  beforeAll(async () => {
    infra = await startInfrastructure();
    databaseUrl = infra.postgres.getConnectionUri();
    const migration = await applyMigrations(databaseUrl);
    expect(migration.code).toBe(0);
    client = newClient(databaseUrl);
    hasher = new PasswordHashService();
    service = new UsersService(client, hasher);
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

  it('persists only irreversible hashes — never the plaintext (FR-004)', async () => {
    const plaintext = 'SharedSecret1!';
    await service.provisionAccount({
      tenantId: DEFAULT_TENANT_ID,
      email: 'hash-a@test.com',
      password: plaintext,
      role: 'PATIENT',
      profile: { fullName: 'Hash A', phone: '+1234567890' },
    });
    const raw = await client.$queryRawUnsafe<Record<string, unknown>[]>(
      'SELECT * FROM "User" WHERE email = $1',
      'hash-a@test.com',
    );
    expect(raw).toHaveLength(1);
    const serialized = JSON.stringify(raw[0]).toLowerCase();
    expect(serialized).not.toContain(plaintext.toLowerCase());
    const stored = await client.user.findUniqueOrThrow({
      where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email: 'hash-a@test.com' } },
    });
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$\d{2}\$/);
    expect(stored.passwordHash).not.toEqual(plaintext);
  });

  it('stores distinct hashes for two accounts sharing one password (SC-002)', async () => {
    const shared = 'SamePassword1!';
    await service.provisionAccount({
      tenantId: DEFAULT_TENANT_ID,
      email: 'twin-one@test.com',
      password: shared,
      role: 'RECEPTIONIST',
    });
    await service.provisionAccount({
      tenantId: DEFAULT_TENANT_ID,
      email: 'twin-two@test.com',
      password: shared,
      role: 'RECEPTIONIST',
    });
    const [one, two] = await Promise.all([
      client.user.findUniqueOrThrow({
        where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email: 'twin-one@test.com' } },
      }),
      client.user.findUniqueOrThrow({
        where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email: 'twin-two@test.com' } },
      }),
    ]);
    expect(one.passwordHash).not.toEqual(two.passwordHash);
    await expect(hasher.verify(shared, one.passwordHash)).resolves.toBe(true);
    await expect(hasher.verify(shared, two.passwordHash)).resolves.toBe(true);
  });

  it('round-trips verification against persisted values', async () => {
    const plaintext = 'RoundTrip1!!';
    await service.provisionAccount({
      tenantId: DEFAULT_TENANT_ID,
      email: 'roundtrip@test.com',
      password: plaintext,
      role: 'DOCTOR',
      profile: { fullName: 'Round Trip', specialty: 'Neurology' },
    });
    const stored = await client.user.findUniqueOrThrow({
      where: { tenantId_email: { tenantId: DEFAULT_TENANT_ID, email: 'roundtrip@test.com' } },
    });
    await expect(hasher.verify(plaintext, stored.passwordHash)).resolves.toBe(true);
    await expect(hasher.verify('NotThePassword!', stored.passwordHash)).resolves.toBe(false);
  });
});
