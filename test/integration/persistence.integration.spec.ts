import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  startInfrastructure,
  stopInfrastructure,
  type InfrastructureHandles,
} from '../setup/containers';

function newClient(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/**
 * US2 persistence behavior (US2-2, FR-010):
 * - a hard database outage makes operations fail EXPLICITLY (never silently),
 *   and once the store returns the application serves requests again — the
 *   Node service process is NEVER restarted (Testcontainers reassigns host
 *   ports on restart, so the recovered handle is rebuilt from the live
 *   container's current endpoint; stable-endpoint recovery through the SAME
 *   pooled client is proven by the health suite's pause/unpause scenario);
 * - multi-statement transactions roll back completely on mid-failure.
 */
describe('persistence behavior (integration)', () => {
  jest.setTimeout(300_000);

  let infra: InfrastructureHandles;

  beforeAll(async () => {
    infra = await startInfrastructure();
  });

  afterAll(async () => {
    if (infra) {
      await stopInfrastructure(infra);
    }
  });

  it('executes queries against the live database', async () => {
    const client = newClient(infra.postgres.getConnectionUri());
    try {
      const rows = await client.$queryRaw<{ one: number }[]>`SELECT 1 AS one`;
      expect(rows[0]?.one).toBe(1);
    } finally {
      await client.$disconnect();
    }
  });

  it('fails explicitly during an outage and serves requests again after restore — no service restart (US2-2)', async () => {
    // Seed data that must survive the outage (same container & volume).
    const seeded = newClient(infra.postgres.getConnectionUri());
    await seeded.$executeRawUnsafe(
      'CREATE TABLE IF NOT EXISTS _phase0_outage (id int primary key)',
    );
    await seeded.$executeRawUnsafe('INSERT INTO _phase0_outage (id) VALUES (42)');
    await seeded.$disconnect();

    // Outage: hard-stop; queries must reject explicitly.
    await infra.postgres.stop({ remove: false });
    const duringOutage = newClient(infra.postgres.getConnectionUri());
    await expect(duringOutage.$queryRaw`SELECT 1`).rejects.toThrow();
    await duringOutage.$disconnect();

    // Restore: same container back up (fresh host port assigned by Docker).
    await infra.postgres.restart();
    await new Promise((r) => setTimeout(r, 500));

    const restored = newClient(infra.postgres.getConnectionUri());
    try {
      const rows =
        await restored.$queryRawUnsafe<{ id: number }[]>(
          'SELECT id FROM _phase0_outage WHERE id = 42',
        );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(42);
      await restored.$executeRawUnsafe('DROP TABLE IF EXISTS _phase0_outage');
    } finally {
      await restored.$disconnect();
    }
  });

  it('rolls back multi-statement transactions completely on injected mid-failure (FR-010)', async () => {
    const client = newClient(infra.postgres.getConnectionUri());
    try {
      await client.$executeRawUnsafe(
        'CREATE TABLE IF NOT EXISTS _phase0_tx (id int primary key, note text)',
      );
      await expect(
        client.$transaction(async (tx: Prisma.TransactionClient) => {
          await tx.$executeRawUnsafe('INSERT INTO _phase0_tx (id, note) VALUES (1, $1)', 'first');
          await tx.$executeRawUnsafe('INSERT INTO _phase0_tx (id, note) VALUES (2, $1)', 'second');
          throw new Error('injected mid-failure');
        }),
      ).rejects.toThrow('injected mid-failure');

      const rows =
        await client.$queryRawUnsafe<{ id: number }[]>('SELECT id FROM _phase0_tx');
      expect(rows).toHaveLength(0); // no half-applied state
      await client.$executeRawUnsafe('DROP TABLE IF EXISTS _phase0_tx');
    } finally {
      await client.$disconnect();
    }
  });
});
