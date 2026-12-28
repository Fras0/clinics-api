import type { PrismaClient } from '@prisma/client';

import { AuthService } from '../../src/modules/auth/auth.service';
import { InvalidCredentialsError } from '../../src/modules/auth/errors';
import { DUMMY_BCRYPT_HASH } from '../../src/modules/auth/auth.constants';
import type { PasswordHashService } from '../../src/modules/users/password-hash.service';
import type { SessionRegistryService } from '../../src/modules/auth/session-registry.service';
import type { RevocationRegistryService } from '../../src/modules/auth/revocation-registry.service';
import type { TokenService } from '../../src/modules/auth/token.service';
import type { UsersService } from '../../src/modules/users/users.service';
import type { ApplicationConfiguration } from '../../src/config/configuration';

const CONFIG = {
  authAccessTtlSeconds: 900,
  authRenewalTtlSeconds: 604_800,
} as const;

interface UserRow {
  id: string;
  email: string;
  role: 'PATIENT';
  status: 'ACTIVE' | 'SUSPENDED';
  passwordHash: string | null;
}

const ACTIVE_USER: UserRow = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'sara@example.com',
  role: 'PATIENT',
  status: 'ACTIVE',
  passwordHash: '$2b$12$real-hash-value-from-database',
};

function newAuthService(userRow: UserRow | null) {
  const db = {
    tenant: {
      findUnique: jest.fn().mockResolvedValue({
        id: '00000000-0000-4000-8000-000000000001',
        slug: 'default',
        name: 'Default Practice',
        status: 'ACTIVE',
      }),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue(userRow),
      findFirst: jest.fn().mockResolvedValue(userRow),
    },
  };
  const hasher = { verify: jest.fn().mockResolvedValue(false) };
  const service = new AuthService(
    {} as UsersService,
    db as unknown as PrismaClient,
    hasher as unknown as PasswordHashService,
    {} as TokenService,
    {} as SessionRegistryService,
    {} as RevocationRegistryService,
    CONFIG as Pick<ApplicationConfiguration, 'authAccessTtlSeconds' | 'authRenewalTtlSeconds'>,
  );
  return { service, hasher };
}

describe('AuthService.login failure parity (unit)', () => {
  it('unknown email performs ONE bcrypt comparison against the constant dummy hash', async () => {
    const { service, hasher } = newAuthService(null);

    await expect(service.login('ghost@example.com', 'whatever-pass')).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );

    expect(hasher.verify).toHaveBeenCalledTimes(1);
    expect(hasher.verify).toHaveBeenCalledWith('whatever-pass', DUMMY_BCRYPT_HASH);
  });

  it('wrong password compares against the real stored hash', async () => {
    const { service, hasher } = newAuthService({ ...ACTIVE_USER });

    await expect(service.login('sara@example.com', 'wrong-password')).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );

    expect(hasher.verify).toHaveBeenCalledTimes(1);
    expect(hasher.verify).toHaveBeenCalledWith('wrong-password', ACTIVE_USER.passwordHash);
  });

  it('suspended accounts fail generically even when the password matches', async () => {
    const suspended: UserRow = { ...ACTIVE_USER, status: 'SUSPENDED' };
    const { service, hasher } = newAuthService(suspended);
    hasher.verify.mockResolvedValue(true);

    await expect(service.login('sara@example.com', 'patient-pass-1')).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
  });

  it('all three causes yield the identical generic error shape with no distinguishing fields', async () => {
    const suspended: UserRow = { ...ACTIVE_USER, status: 'SUSPENDED' };
    const unknownEmail = newAuthService(null).service;
    const wrongPassword = newAuthService({ ...ACTIVE_USER }).service;
    const deactivated = newAuthService(suspended).service;

    const failures = await Promise.allSettled([
      unknownEmail.login('ghost@example.com', 'x-pass-123'),
      wrongPassword.login('sara@example.com', 'wrong-password'),
      deactivated.login('sara@example.com', 'patient-pass-1'),
    ]);

    const reasons = failures.map((outcome) =>
      outcome.status === 'rejected' ? outcome.reason : outcome.value,
    );
    for (const reason of reasons) {
      expect(reason).toBeInstanceOf(InvalidCredentialsError);
      expect(reason.message).toBe(new InvalidCredentialsError().message);
      expect(Object.keys(reason)).toEqual(expect.not.arrayContaining(['cause', 'reason']));
    }
  });
});
