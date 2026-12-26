import { EnvironmentValidationError, parseEnvironment } from '../../src/config/env.validation';

const SECRET = 'integration-test-access-secret-0123456789';
const RENEWAL = 'integration-test-renewal-secret-0123456789';

function environment(overrides: Record<string, string>): Record<string, unknown> {
  return {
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

describe('storage environment credentials (FR-010)', () => {
  it('rejects production when STORAGE_ACCESS_KEY is rustfsadmin', () => {
    const issues = issuesOf({
      NODE_ENV: 'production',
      STORAGE_ACCESS_KEY: 'rustfsadmin',
      STORAGE_SECRET_KEY: 'production-secret-value',
    });
    expect(issues).toContain('STORAGE_ACCESS_KEY');
  });

  it('rejects production when STORAGE_SECRET_KEY is rustfsadmin', () => {
    const issues = issuesOf({
      NODE_ENV: 'production',
      STORAGE_ACCESS_KEY: 'production-access-value',
      STORAGE_SECRET_KEY: 'rustfsadmin',
    });
    expect(issues).toContain('STORAGE_SECRET_KEY');
  });

  it('accepts rustfsadmin when NODE_ENV is development', () => {
    const parsed = parseEnvironment(
      environment({
        NODE_ENV: 'development',
        STORAGE_ACCESS_KEY: 'rustfsadmin',
        STORAGE_SECRET_KEY: 'rustfsadmin',
      }),
    );
    expect(parsed.STORAGE_ACCESS_KEY).toBe('rustfsadmin');
    expect(parsed.STORAGE_SECRET_KEY).toBe('rustfsadmin');
  });

  it('accepts rustfsadmin when NODE_ENV is test', () => {
    const parsed = parseEnvironment(
      environment({
        NODE_ENV: 'test',
        STORAGE_ACCESS_KEY: 'rustfsadmin',
        STORAGE_SECRET_KEY: 'rustfsadmin',
      }),
    );
    expect(parsed.NODE_ENV).toBe('test');
    expect(parsed.STORAGE_ACCESS_KEY).toBe('rustfsadmin');
  });

  it('accepts production when neither credential is rustfsadmin', () => {
    const parsed = parseEnvironment(
      environment({
        NODE_ENV: 'production',
        STORAGE_ACCESS_KEY: 'production-access-value',
        STORAGE_SECRET_KEY: 'production-secret-value',
        REDIS_PASSWORD: 'production-redis-password',
      }),
    );
    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.STORAGE_BUCKET).toBe('clinics');
    expect(parsed.STORAGE_PRESIGN_EXPIRY_SECONDS).toBe(900);
  });
});
