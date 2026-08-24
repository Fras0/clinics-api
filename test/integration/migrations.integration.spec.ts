import { PrismaClient } from '@prisma/client';
import { execFile } from 'node:child_process';
import { join } from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';
import {
  startInfrastructure,
  stopInfrastructure,
  type InfrastructureHandles,
} from '../setup/containers';

const PRISMA_CLI = join('node_modules', 'prisma', 'build', 'index.js');

function newClient(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/**
 * US2 migration workflow (FR-007, FR-008, SC-008): the committed ordered
 * migration history is applied by explicit CLI command only; replaying it on an
 * empty database yields a working schema and re-applying changes nothing.
 */
describe('migrations (integration)', () => {
  jest.setTimeout(300_000);

  let infra: InfrastructureHandles;
  let databaseUrl: string;

  function runMigrateDeploy(): Promise<{ code: number; output: string }> {
    return new Promise((resolve) => {
      execFile(
        process.execPath,
        [PRISMA_CLI, 'migrate', 'deploy'],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: databaseUrl },
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          if (err) {
            resolve({
              code: typeof err.code === 'number' ? err.code : 1,
              output: `${stdout}${stderr}`,
            });
          } else {
            resolve({ code: 0, output: stdout });
          }
        },
      );
    });
  }

  beforeAll(async () => {
    infra = await startInfrastructure();
    databaseUrl = infra.postgres.getConnectionUri();
  });

  afterAll(async () => {
    if (infra) {
      await stopInfrastructure(infra);
    }
  });

  it('applies the full migration set to an empty database producing a working schema (FR-007)', async () => {
    const first = await runMigrateDeploy();
    expect(first.code).toBe(0);

    // The schema works: connect and execute a query through Prisma against it.
    const client = newClient(databaseUrl);
    try {
      const result = await client.$queryRaw`SELECT current_database() AS db`;
      expect(Array.isArray(result)).toBe(true);
    } finally {
      await client.$disconnect();
    }
  });

  it('re-applying immediately changes nothing and raises no errors — idempotent (FR-008 / SC-008)', async () => {
    const second = await runMigrateDeploy();
    expect(second.code).toBe(0);
    expect(second.output).not.toMatch(/error|failed|drift/i);
    // No pending migrations remain: deploy reports nothing left to apply.
    expect(second.output.toLowerCase()).not.toContain('applying');
  });

  it('re-running migrations preserves rows in unaffected structures (US2-3 additive safety)', async () => {
    const client = newClient(databaseUrl);
    try {
      await client.$executeRawUnsafe(
        'CREATE TABLE IF NOT EXISTS _phase0_scratch (id int primary key, note text)',
      );
      await client.$executeRawUnsafe(
        'INSERT INTO _phase0_scratch (id, note) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET note = EXCLUDED.note',
        'survives-migrations',
      );

      const rerun = await runMigrateDeploy();
      expect(rerun.code).toBe(0);

      const rows = await client.$queryRawUnsafe<{ id: number; note: string }[]>(
        'SELECT id, note FROM _phase0_scratch WHERE id = 1',
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.note).toBe('survives-migrations');

      await client.$executeRawUnsafe('DROP TABLE IF EXISTS _phase0_scratch');
    } finally {
      await client.$disconnect();
    }
  });
});
