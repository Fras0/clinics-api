import { loadConfiguration } from '../../src/config/configuration';
import { EnvironmentValidationError, parseEnvironment } from '../../src/config/env.validation';

const SECRET = 'integration-test-access-secret-0123456789';
const RENEWAL = 'integration-test-renewal-secret-0123456789';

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

describe('catalog and rate-limit environment (009)', () => {
  it('defaults docs on, limiting on, clinic 100, credential 5, catalog 300, and trust proxy off', () => {
    const parsed = parseEnvironment(environment());
    expect(parsed.API_DOCS_ENABLED).toBe(true);
    expect(parsed.RATE_LIMIT_ENABLED).toBe(true);
    expect(parsed.RATE_LIMIT_CLINIC_MAX).toBe(100);
    expect(parsed.RATE_LIMIT_CREDENTIAL_MAX).toBe(5);
    expect(parsed.RATE_LIMIT_DOCS_MAX).toBe(300);
    expect(parsed.TRUST_PROXY).toBe(false);
  });

  it('parses true and false strings to booleans', () => {
    const parsed = parseEnvironment(
      environment({
        API_DOCS_ENABLED: 'false',
        RATE_LIMIT_ENABLED: 'false',
        TRUST_PROXY: 'true',
      }),
    );
    expect(parsed.API_DOCS_ENABLED).toBe(false);
    expect(parsed.RATE_LIMIT_ENABLED).toBe(false);
    expect(parsed.TRUST_PROXY).toBe(true);
  });

  it('rejects a non-boolean flag with the aggregate startup report', () => {
    const issues = issuesOf({ API_DOCS_ENABLED: 'yes' });
    expect(issues).toContain('API_DOCS_ENABLED');
  });

  it('rejects a non-positive clinic maximum', () => {
    const issues = issuesOf({ RATE_LIMIT_CLINIC_MAX: '0' });
    expect(issues).toContain('RATE_LIMIT_CLINIC_MAX');
  });

  it('rejects a missing required existing key', () => {
    try {
      parseEnvironment({
        NODE_ENV: 'test',
        REDIS_URL: 'redis://localhost:6437',
        AUTH_JWT_SECRET: SECRET,
        AUTH_JWT_RENEWAL_SECRET: RENEWAL,
      });
      throw new Error('expected parseEnvironment to reject the environment');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvironmentValidationError);
      expect((error as EnvironmentValidationError).issues.join('\n')).toContain('DATABASE_URL');
    }
  });

  it('still rejects rustfsadmin when NODE_ENV is production', () => {
    const issues = issuesOf({
      NODE_ENV: 'production',
      STORAGE_ACCESS_KEY: 'rustfsadmin',
      STORAGE_SECRET_KEY: 'production-secret-value',
    });
    expect(issues).toContain('STORAGE_ACCESS_KEY');
  });

  it('exposes the six new settings on ApplicationConfiguration', () => {
    const config = loadConfiguration(
      environment({
        API_DOCS_ENABLED: 'false',
        RATE_LIMIT_ENABLED: 'false',
        RATE_LIMIT_CLINIC_MAX: '12',
        RATE_LIMIT_CREDENTIAL_MAX: '3',
        RATE_LIMIT_DOCS_MAX: '40',
        TRUST_PROXY: 'true',
      }),
    );
    expect(config.apiDocsEnabled).toBe(false);
    expect(config.rateLimitEnabled).toBe(false);
    expect(config.rateLimitClinicMax).toBe(12);
    expect(config.rateLimitCredentialMax).toBe(3);
    expect(config.rateLimitDocsMax).toBe(40);
    expect(config.trustProxy).toBe(true);
  });
});
