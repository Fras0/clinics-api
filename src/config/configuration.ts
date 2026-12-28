import type { EnvironmentVariables } from './env.schema';
import {
  EnvironmentValidationError,
  formatValidationReport,
  parseEnvironment,
} from './env.validation';

export { EnvironmentValidationError, formatValidationReport, parseEnvironment };
export type { EnvironmentVariables };

export type NodeEnv = 'development' | 'test' | 'production';

/**
 * Typed, immutable snapshot of validated runtime settings (data-model.md
 * `ApplicationConfiguration`). Constructed exclusively from a Zod-validated parse;
 * never partially valid (FR-001).
 */
export interface ApplicationConfiguration {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly redisPassword: string | undefined;
  readonly healthProbeTimeoutMs: number;
  readonly gracefulShutdownTimeoutMs: number;
  readonly authJwtSecret: string;
  readonly authJwtRenewalSecret: string;
  readonly authAccessTtlSeconds: number;
  readonly authRenewalTtlSeconds: number;
  readonly appointmentBookingHorizonDays: number;
  readonly appointmentPatientCancelCutoffMinutes: number;
  readonly appointmentSlotLockTtlMs: number;
  readonly appointmentListMaxPageSize: number;
  readonly medicalRecordCreationDeadlineHours: number;
  readonly medicalRecordAmendmentWindowHours: number;
  readonly followUpReminderLeadDays: number;
  readonly clinicalAuditRetentionYears: number;
  readonly storage: StorageConfiguration;
  readonly corsOrigins: readonly string[];
  readonly apiDocsEnabled: boolean;
  readonly rateLimitEnabled: boolean;
  readonly rateLimitClinicMax: number;
  readonly rateLimitCredentialMax: number;
  readonly rateLimitDocsMax: number;
  readonly trustProxy: boolean;
  readonly instanceId: string | undefined;
  readonly otelExporterOtlpEndpoint: string | undefined;
}

/** Frozen object-store settings. Credentials `rustfsadmin` are rejected in production. */
export interface StorageConfiguration {
  readonly endpoint: string;
  readonly publicEndpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKey: string;
  readonly secretKey: string;
  readonly forcePathStyle: boolean;
  readonly presignExpirySeconds: number;
  readonly maxFileSizeBytes: number;
  readonly corsOrigins: readonly string[];
}

/** Injection token for the validated configuration snapshot. */
export const APP_CONFIG = Symbol('APP_CONFIG');

function buildConfiguration(env: EnvironmentVariables): ApplicationConfiguration {
  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    redisPassword: env.REDIS_PASSWORD,
    healthProbeTimeoutMs: env.HEALTH_PROBE_TIMEOUT_MS,
    gracefulShutdownTimeoutMs: env.GRACEFUL_SHUTDOWN_TIMEOUT_MS,
    authJwtSecret: env.AUTH_JWT_SECRET,
    authJwtRenewalSecret: env.AUTH_JWT_RENEWAL_SECRET,
    authAccessTtlSeconds: env.AUTH_ACCESS_TTL_SECONDS,
    authRenewalTtlSeconds: env.AUTH_RENEWAL_TTL_SECONDS,
    appointmentBookingHorizonDays: env.APPOINTMENT_BOOKING_HORIZON_DAYS,
    appointmentPatientCancelCutoffMinutes: env.APPOINTMENT_PATIENT_CANCEL_CUTOFF_MINUTES,
    appointmentSlotLockTtlMs: env.APPOINTMENT_SLOT_LOCK_TTL_MS,
    appointmentListMaxPageSize: env.APPOINTMENT_LIST_MAX_PAGE_SIZE,
    medicalRecordCreationDeadlineHours: env.MEDICAL_RECORD_CREATION_DEADLINE_HOURS,
    medicalRecordAmendmentWindowHours: env.MEDICAL_RECORD_AMENDMENT_WINDOW_HOURS,
    followUpReminderLeadDays: env.FOLLOW_UP_REMINDER_LEAD_DAYS,
    clinicalAuditRetentionYears: env.CLINICAL_AUDIT_RETENTION_YEARS,
    storage: Object.freeze({
      endpoint: env.STORAGE_ENDPOINT,
      publicEndpoint: env.STORAGE_PUBLIC_ENDPOINT ?? env.STORAGE_ENDPOINT,
      region: env.STORAGE_REGION,
      bucket: env.STORAGE_BUCKET,
      accessKey: env.STORAGE_ACCESS_KEY,
      secretKey: env.STORAGE_SECRET_KEY,
      forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
      presignExpirySeconds: env.STORAGE_PRESIGN_EXPIRY_SECONDS,
      maxFileSizeBytes: env.STORAGE_MAX_FILE_SIZE_BYTES,
      corsOrigins: Object.freeze(
        env.STORAGE_CORS_ORIGINS.split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      ),
    }),
    corsOrigins: Object.freeze(
      env.CORS_ORIGINS.split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    ),
    apiDocsEnabled: env.API_DOCS_ENABLED,
    rateLimitEnabled: env.RATE_LIMIT_ENABLED,
    rateLimitClinicMax: env.RATE_LIMIT_CLINIC_MAX,
    rateLimitCredentialMax: env.RATE_LIMIT_CREDENTIAL_MAX,
    rateLimitDocsMax: env.RATE_LIMIT_DOCS_MAX,
    trustProxy: env.TRUST_PROXY,
    instanceId: env.INSTANCE_ID,
    otelExporterOtlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
}

/**
 * Validates the given environment and returns the typed, immutable snapshot.
 */
export function loadConfiguration(
  env: Record<string, unknown> = process.env,
): ApplicationConfiguration {
  return buildConfiguration(parseEnvironment(env));
}
