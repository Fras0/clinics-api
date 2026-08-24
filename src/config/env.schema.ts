import { z } from 'zod';

/**
 * Environment schema (FR-001). Parsed ONCE against the whole process environment;
 * ALL issues are aggregated by Zod and reported together at startup (SC-001).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65_535)
    .default(3000),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  HEALTH_PROBE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(2_000),
  GRACEFUL_SHUTDOWN_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(10_000),
  SEED_ADMIN_EMAIL: z.email().transform((v) => v.trim().toLowerCase()).optional(),
  SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
  SEED_TEST_ACCOUNTS_PASSWORD: z.string().min(8).optional(),
});

export type EnvironmentVariables = z.infer<typeof envSchema>;
