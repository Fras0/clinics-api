import { z } from 'zod';

const PLACEHOLDER_ACCESS_SECRET = 'change-me-access-secret-min-32-chars';
const PLACEHOLDER_RENEWAL_SECRET = 'change-me-renewal-secret-min-32-chars';

/**
 * Environment schema (FR-001). Parsed ONCE against the whole process environment;
 * ALL issues are aggregated by Zod and reported together at startup (SC-001).
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    REDIS_PASSWORD: z.string().min(1).optional(),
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
    STORAGE_ENDPOINT: z.url().default('http://localhost:9000'),
    STORAGE_PUBLIC_ENDPOINT: z.url().optional(),
    STORAGE_REGION: z.string().min(1).default('us-east-1'),
    STORAGE_BUCKET: z.string().min(1).default('clinics'),
    STORAGE_ACCESS_KEY: z.string().min(1).default('rustfsadmin'),
    STORAGE_SECRET_KEY: z.string().min(1).default('rustfsadmin'),
    STORAGE_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    STORAGE_PRESIGN_EXPIRY_SECONDS: z.coerce.number().int().positive().default(900),
    STORAGE_MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(52_428_800),
    STORAGE_CORS_ORIGINS: z.string().min(1).default('http://localhost:3000'),
    CORS_ORIGINS: z
      .string()
      .default('')
      .superRefine((value, ctx) => {
        const origins = value
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0);
        for (const origin of origins) {
          try {
            const parsed = new URL(origin);
            if (
              (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
              parsed.origin !== origin
            ) {
              ctx.addIssue({
                code: 'custom',
                message: `Invalid CORS origin "${origin}": expected http(s) origin without path`,
              });
            }
          } catch {
            ctx.addIssue({
              code: 'custom',
              message: `Invalid CORS origin "${origin}": must be a valid http(s) URL origin`,
            });
          }
        }
      }),
    API_DOCS_ENABLED: z.enum(['true', 'false']).optional(),
    RATE_LIMIT_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    RATE_LIMIT_CLINIC_MAX: z.coerce.number().int().positive().default(100),
    RATE_LIMIT_CREDENTIAL_MAX: z.coerce.number().int().positive().default(5),
    RATE_LIMIT_DOCS_MAX: z.coerce.number().int().positive().default(300),
    TRUST_PROXY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    INSTANCE_ID: z.string().min(1).optional(),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_JWT_SECRET === env.AUTH_JWT_RENEWAL_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_JWT_RENEWAL_SECRET'],
        message: 'AUTH_JWT_SECRET and AUTH_JWT_RENEWAL_SECRET must be distinct',
      });
    }
    if (env.NODE_ENV !== 'production') {
      return;
    }
    const storageMessage = 'rustfsadmin credentials are not allowed when NODE_ENV is production';
    if (env.STORAGE_ACCESS_KEY === 'rustfsadmin') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_ACCESS_KEY'],
        message: storageMessage,
      });
    }
    if (env.STORAGE_SECRET_KEY === 'rustfsadmin') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_SECRET_KEY'],
        message: storageMessage,
      });
    }
    if (env.AUTH_JWT_SECRET === PLACEHOLDER_ACCESS_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_JWT_SECRET'],
        message: 'placeholder JWT secrets are not allowed when NODE_ENV is production',
      });
    }
    if (env.AUTH_JWT_RENEWAL_SECRET === PLACEHOLDER_RENEWAL_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_JWT_RENEWAL_SECRET'],
        message: 'placeholder JWT secrets are not allowed when NODE_ENV is production',
      });
    }
    if (env.REDIS_PASSWORD === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['REDIS_PASSWORD'],
        message: 'REDIS_PASSWORD is required when NODE_ENV is production',
      });
    }
  })
  .transform((env) => ({
    ...env,
    API_DOCS_ENABLED:
      env.API_DOCS_ENABLED === undefined
        ? env.NODE_ENV !== 'production'
        : env.API_DOCS_ENABLED === 'true',
  }));

export type EnvironmentVariables = z.infer<typeof envSchema>;
