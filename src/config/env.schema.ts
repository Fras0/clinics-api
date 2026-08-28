import { z } from 'zod';

/**
 * Environment schema (FR-001). Parsed ONCE against the whole process environment;
 * ALL issues are aggregated by Zod and reported together at startup (SC-001).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  HEALTH_PROBE_TIMEOUT_MS: z.coerce.number().int().positive().default(2_000),
  GRACEFUL_SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  SEED_ADMIN_EMAIL: z
    .email()
    .transform((v) => v.trim().toLowerCase())
    .optional(),
  SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
  SEED_TEST_ACCOUNTS_PASSWORD: z.string().min(8).optional(),
  AUTH_JWT_SECRET: z.string().min(32),
  AUTH_JWT_RENEWAL_SECRET: z.string().min(32),
  AUTH_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  AUTH_RENEWAL_TTL_SECONDS: z.coerce.number().int().positive().default(604_800),
  APPOINTMENT_BOOKING_HORIZON_DAYS: z.coerce.number().int().positive().default(90),
  APPOINTMENT_PATIENT_CANCEL_CUTOFF_MINUTES: z.coerce.number().int().positive().default(120),
  APPOINTMENT_SLOT_LOCK_TTL_MS: z.coerce.number().int().positive().default(5_000),
  APPOINTMENT_LIST_MAX_PAGE_SIZE: z.coerce.number().int().positive().default(100),
  MEDICAL_RECORD_CREATION_DEADLINE_HOURS: z.coerce.number().int().positive().default(72),
  MEDICAL_RECORD_AMENDMENT_WINDOW_HOURS: z.coerce.number().int().positive().default(24),
  FOLLOW_UP_REMINDER_LEAD_DAYS: z.coerce.number().int().positive().default(7),
  CLINICAL_AUDIT_RETENTION_YEARS: z.coerce.number().int().positive().default(7),
});

export type EnvironmentVariables = z.infer<typeof envSchema>;
