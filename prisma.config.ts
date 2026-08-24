import path from 'node:path';
import { defineConfig } from 'prisma/config';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Prisma 7 configuration. Connection URLs live here (not in schema.prisma).
 * Migrations are applied EXCLUSIVELY via explicit CLI commands
 * (`npm run db:migrate` / `db:migrate:dev`) — never at application boot (FR-022).
 */
export default defineConfig({
  schema: path.join(__dirname, 'prisma', 'schema.prisma'),
  // Required by `migrate dev` (authoring) and introspection; the driver-adapter
  // below is used by `migrate deploy`/`migrate resolve` at apply time.
  datasource: {
    url: process.env.DATABASE_URL ?? '',
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL ?? undefined,
  },
  migrate: {
    adapter: async () => {
      const url = process.env.DATABASE_URL;
      if (!url) {
        throw new Error('DATABASE_URL is not set — cannot run migrations.');
      }
      return new PrismaPg({ connectionString: url, max: 1 });
    },
  },
});
