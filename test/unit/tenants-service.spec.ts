import { Prisma } from '@prisma/client';

import {
  TenantNotFoundError,
  TenantSlugTakenError,
} from '../../src/modules/tenants/errors';
import { TenantsService } from '../../src/modules/tenants/tenants.service';

function makeDb() {
  const tx = {
    tenant: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    user: {
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    authSession: {
      deleteMany: jest.fn(),
    },
  };
  const db = {
    $transaction: jest.fn(async <T>(work: (txClient: Prisma.TransactionClient) => Promise<T>) =>
      work(tx as unknown as Prisma.TransactionClient),
    ),
    tenant: {
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
    },
  };
  return { tx, db };
}

describe('TenantsService (unit)', () => {
  const hasher = { hash: jest.fn().mockResolvedValue('hashed-password') };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('atomically creates tenant and initial ADMIN user normalizing slug and email', async () => {
    const { tx, db } = makeDb();
    const now = new Date('2026-12-28T10:00:00.000Z');
    tx.tenant.create.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'riyadh-physio',
      name: 'Riyadh Physio',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });
    tx.user.create.mockResolvedValue({
      id: '22222222-2222-4222-8222-222222222222',
      email: 'admin@riyadhphysio.sa',
      role: 'ADMIN',
      status: 'ACTIVE',
    });

    const service = new TenantsService(
      db as unknown as ConstructorParameters<typeof TenantsService>[0],
      hasher,
    );

    const result = await service.createTenant({
      slug: ' Riyadh-Physio ',
      name: 'Riyadh Physio',
      admin: {
        email: 'ADMIN@RiyadhPhysio.sa',
        password: 'StrongPassword123!',
        firstName: 'Omar',
        lastName: 'Al-Harbi',
        phone: '+966500000001',
      },
    });

    expect(tx.tenant.create).toHaveBeenCalledWith({
      data: {
        slug: 'riyadh-physio',
        name: 'Riyadh Physio',
        status: 'ACTIVE',
      },
    });
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: '11111111-1111-4111-8111-111111111111',
          email: 'admin@riyadhphysio.sa',
          role: 'ADMIN',
        }),
      }),
    );
    expect(result.tenant.slug).toBe('riyadh-physio');
    expect(result.admin.fullName).toBe('Omar Al-Harbi');
  });

  it('maps P2002 duplicate slug to TenantSlugTakenError (409)', async () => {
    const { tx, db } = makeDb();
    tx.tenant.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.9.1',
      }),
    );

    const service = new TenantsService(
      db as unknown as ConstructorParameters<typeof TenantsService>[0],
      hasher,
    );

    await expect(
      service.createTenant({
        slug: 'riyadh-physio',
        name: 'Riyadh Physio',
        admin: {
          email: 'admin@riyadhphysio.sa',
          password: 'StrongPassword123!',
          firstName: 'Omar',
          lastName: 'Al-Harbi',
        },
      }),
    ).rejects.toThrow(TenantSlugTakenError);
  });

  it('throws TenantNotFoundError when reading an unknown tenant', async () => {
    const { db } = makeDb();
    db.tenant.findUnique.mockResolvedValue(null);

    const service = new TenantsService(
      db as unknown as ConstructorParameters<typeof TenantsService>[0],
      hasher,
    );

    await expect(service.getTenant('33333333-3333-4333-8333-333333333333')).rejects.toThrow(
      TenantNotFoundError,
    );
  });

  it('suspending a tenant advances sessionsInvalidBefore and deletes all tenant AuthSessions atomically', async () => {
    const { tx, db } = makeDb();
    const now = new Date('2026-12-28T10:00:00.000Z');
    tx.tenant.findUnique.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'riyadh-physio',
      name: 'Riyadh Physio',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });
    tx.tenant.update.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'riyadh-physio',
      name: 'Riyadh Physio',
      status: 'SUSPENDED',
      createdAt: now,
      updatedAt: now,
    });
    tx.user.updateMany.mockResolvedValue({ count: 3 });
    tx.authSession.deleteMany.mockResolvedValue({ count: 4 });

    const service = new TenantsService(
      db as unknown as ConstructorParameters<typeof TenantsService>[0],
      hasher,
    );

    const updated = await service.updateTenant('11111111-1111-4111-8111-111111111111', {
      status: 'SUSPENDED',
    });

    expect(updated.status).toBe('SUSPENDED');
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { tenantId: '11111111-1111-4111-8111-111111111111' },
      data: { sessionsInvalidBefore: expect.any(Date) },
    });
    expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
      where: { user: { tenantId: '11111111-1111-4111-8111-111111111111' } },
    });
  });
});
