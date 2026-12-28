import { loadConfiguration } from '../../src/config/configuration';
import { EnvironmentValidationError, parseEnvironment } from '../../src/config/env.validation';

const SECRET = 'integration-test-access-secret-0123456789';
const RENEWAL = 'integration-test-renewal-secret-0123456789';
const PLACEHOLDER_ACCESS = 'change-me-access-secret-min-32-chars';
const PLACEHOLDER_RENEWAL = 'change-me-renewal-secret-min-32-chars';

function environment(overrides: Record<string, string> = {}): Record<string, unknown> {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/clinics',
    REDIS_URL: 'redis://localhost:6437',
    AUTH_JWT_SECRET: SECRET,
    AUTH_JWT_RENEWAL_SECRET: RENEWAL,
    STORAGE_ENDPOINT: 'http://127.0.0.1:9000',
    ...overrides,
  };
}

function issuesOf(overrides: Record<string, string>): string {
  try {
    parseEnvironment(environment(overrides));
  } catch (error) {
    expect(error).toBeInstanceOf(EnvironmentValidationError);
    return (error as EnvironmentValidationError).issues.join('\n');
  }
  throw new Error('expected parseEnvironment to reject the environment');
}

describe('hardening environment (010)', () => {
  it('rejects identical access and renewal secrets in every environment', () => {
    const issues = issuesOf({
      AUTH_JWT_SECRET: SECRET,
      AUTH_JWT_RENEWAL_SECRET: SECRET,
    });
    expect(issues).toMatch(/AUTH_JWT_SECRET|AUTH_JWT_RENEWAL_SECRET/);
  });

  it('rejects production placeholder JWT secrets', () => {
    const issues = issuesOf({
      NODE_ENV: 'production',
      AUTH_JWT_SECRET: PLACEHOLDER_ACCESS,
      AUTH_JWT_RENEWAL_SECRET: PLACEHOLDER_RENEWAL,
      STORAGE_ACCESS_KEY: 'production-access-value',
      STORAGE_SECRET_KEY: 'production-secret-value',
      REDIS_PASSWORD: 'production-redis-password',
    });
    expect(issues).toContain('AUTH_JWT_SECRET');
    expect(issues).toContain('AUTH_JWT_RENEWAL_SECRET');
  });

  it('rejects production when REDIS_PASSWORD is missing', () => {
    const issues = issuesOf({
      NODE_ENV: 'production',
      STORAGE_ACCESS_KEY: 'production-access-value',
      STORAGE_SECRET_KEY: 'production-secret-value',
    });
    expect(issues).toContain('REDIS_PASSWORD');
  });

  it('still rejects rustfsadmin in production', () => {
    const issues = issuesOf({
      NODE_ENV: 'production',
      STORAGE_ACCESS_KEY: 'rustfsadmin',
      STORAGE_SECRET_KEY: 'production-secret-value',
      REDIS_PASSWORD: 'production-redis-password',
    });
    expect(issues).toContain('STORAGE_ACCESS_KEY');
  });

  it('defaults API_DOCS_ENABLED to false in production when unset', () => {
    const parsed = parseEnvironment(
      environment({
        NODE_ENV: 'production',
        STORAGE_ACCESS_KEY: 'production-access-value',
        STORAGE_SECRET_KEY: 'production-secret-value',
        REDIS_PASSWORD: 'production-redis-password',
      }),
    );
    expect(parsed.API_DOCS_ENABLED).toBe(false);
  });

  it('defaults API_DOCS_ENABLED to true in development and test when unset', () => {
    expect(parseEnvironment(environment({ NODE_ENV: 'development' })).API_DOCS_ENABLED).toBe(true);
    expect(parseEnvironment(environment({ NODE_ENV: 'test' })).API_DOCS_ENABLED).toBe(true);
  });

  it('lets an explicit API_DOCS_ENABLED value win', () => {
    expect(
      parseEnvironment(
        environment({
          NODE_ENV: 'production',
          STORAGE_ACCESS_KEY: 'production-access-value',
          STORAGE_SECRET_KEY: 'production-secret-value',
          REDIS_PASSWORD: 'production-redis-password',
          API_DOCS_ENABLED: 'true',
        }),
      ).API_DOCS_ENABLED,
    ).toBe(true);
    expect(parseEnvironment(environment({ API_DOCS_ENABLED: 'false' })).API_DOCS_ENABLED).toBe(
      false,
    );
  });

  it('treats INSTANCE_ID and OTEL_EXPORTER_OTLP_ENDPOINT as optional', () => {
    const parsed = parseEnvironment(environment());
    expect(parsed.INSTANCE_ID).toBeUndefined();
    expect(parsed.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();

    const withOptional = parseEnvironment(
      environment({
        INSTANCE_ID: 'clinics-api-1',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
      }),
    );
    expect(withOptional.INSTANCE_ID).toBe('clinics-api-1');
    expect(withOptional.OTEL_EXPORTER_OTLP_ENDPOINT).toBe('http://localhost:4318');
  });

  it('exposes the new settings on ApplicationConfiguration', () => {
    const config = loadConfiguration(
      environment({
        INSTANCE_ID: 'copy-a',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
        REDIS_PASSWORD: 'local-redis',
      }),
    );
    expect(config.instanceId).toBe('copy-a');
    expect(config.otelExporterOtlpEndpoint).toBe('http://localhost:4318');
    expect(config.redisPassword).toBe('local-redis');
  });

  it('parses CORS_ORIGINS into a frozen array and rejects invalid origins', () => {
    const emptyConfig = loadConfiguration(environment());
    expect(emptyConfig.corsOrigins).toEqual([]);

    const configured = loadConfiguration(
      environment({
        CORS_ORIGINS: 'http://localhost:8080, https://app.flexa.clinic ',
      }),
    );
    expect(configured.corsOrigins).toEqual([
      'http://localhost:8080',
      'https://app.flexa.clinic',
    ]);

    const issues = issuesOf({
      CORS_ORIGINS: 'http://localhost:8080,not-a-url',
    });
    expect(issues).toContain('CORS_ORIGINS');

    const pathIssues = issuesOf({
      CORS_ORIGINS: 'https://app.flexa.clinic/subpath',
    });
    expect(pathIssues).toContain('CORS_ORIGINS');
  });
});
