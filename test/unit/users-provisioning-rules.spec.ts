import { Prisma, type Role } from '@prisma/client';

import {
  AccountSuspendedError,
  CannotSuspendSelfError,
  EmailTakenError,
  PasswordPolicyError,
  ProfileInvalidError,
  ProvisionRoleForbiddenError,
  RoleInvalidError,
} from '../../src/modules/users/errors';
import { UsersService } from '../../src/modules/users/users.service';

const ROLES_WITHOUT_PROFILE = ['ADMIN', 'RECEPTIONIST'] as const;

function buildStubs() {
  const userCreate = jest.fn().mockResolvedValue({});
  const tx = {
    user: { create: userCreate },
  } as unknown as Prisma.TransactionClient;
  const db = {
    $transaction: <T>(work: (txClient: Prisma.TransactionClient) => Promise<T>) => work(tx),
  };
  const hasher = { hash: jest.fn().mockResolvedValue('$2a$12$storedhash'), verify: jest.fn() };
  const service = new UsersService(db as never, hasher as never);
  return { service, userCreate, hasher };
}

describe('provisioning boundary rules (unit)', () => {
  it('rejects an unsupported role without touching the database', async () => {
    const { service, userCreate, hasher } = buildStubs();
    await expect(
      service.provisionAccount({
        role: 'SUPERUSER' as unknown as Role,
        email: 'x@test.com',
        password: 'LongEnough1!',
        profile: { fullName: 'X Test' },
      }),
    ).rejects.toThrow(RoleInvalidError);
    expect(userCreate).not.toHaveBeenCalled();
    expect(hasher.hash).not.toHaveBeenCalled();
  });

  it('enforces the minimum password length before hashing or persistence', async () => {
    const { service, userCreate, hasher } = buildStubs();
    await expect(
      service.provisionAccount({
        role: 'PATIENT',
        email: 'short@test.com',
        password: 'short',
        profile: { fullName: 'Short Pass', phone: '+123456789' },
      }),
    ).rejects.toThrow(PasswordPolicyError);
    expect(hasher.hash).not.toHaveBeenCalled();
    expect(userCreate).not.toHaveBeenCalled();
  });

  it('canonicalizes email to trimmed lowercase before persistence', async () => {
    const { service, userCreate } = buildStubs();
    await service.provisionAccount({
      role: 'DOCTOR',
      email: '  Jane.Doe@Example.COM  ',
      password: 'LongEnough1!',
      profile: { fullName: 'Jane Doe', specialty: 'Physiotherapy' },
    });
    expect(userCreate).toHaveBeenCalledTimes(1);
    const data = userCreate.mock.calls[0][0].data;
    expect(data.email).toBe('jane.doe@example.com');
  });

  it('creates a linked PatientProfile only for PATIENT accounts', async () => {
    const { service, userCreate } = buildStubs();
    await service.provisionAccount({
      role: 'PATIENT',
      email: 'patient@test.com',
      password: 'LongEnough1!',
      profile: { fullName: 'Pat Ient', phone: '+1234567890' },
    });
    const data = userCreate.mock.calls[0][0].data;
    expect(data.patientProfile).toEqual({
      create: { fullName: 'Pat Ient', phone: '+1234567890' },
    });
    expect(data.doctorProfile).toBeUndefined();
  });

  it('creates a linked DoctorProfile only for DOCTOR accounts', async () => {
    const { service, userCreate } = buildStubs();
    await service.provisionAccount({
      role: 'DOCTOR',
      email: 'doctor@test.com',
      password: 'LongEnough1!',
      profile: { fullName: 'Doc Tor', specialty: 'Cardiology' },
    });
    const data = userCreate.mock.calls[0][0].data;
    expect(data.doctorProfile).toEqual({
      create: { fullName: 'Doc Tor', specialty: 'Cardiology' },
    });
    expect(data.patientProfile).toBeUndefined();
  });

  it.each(ROLES_WITHOUT_PROFILE)(
    'stores %s without any specialized profile record',
    async (role) => {
      const { service, userCreate } = buildStubs();
      await service.provisionAccount({
        role,
        email: `${role.toLowerCase()}@test.com`,
        password: 'LongEnough1!',
      });
      const data = userCreate.mock.calls[0][0].data;
      expect(data.patientProfile).toBeUndefined();
      expect(data.doctorProfile).toBeUndefined();
    },
  );

  it('rejects incomplete DOCTOR profile details', async () => {
    const { service, userCreate } = buildStubs();
    await expect(
      service.provisionAccount({
        role: 'DOCTOR',
        email: 'nospecialty@test.com',
        password: 'LongEnough1!',
        profile: { fullName: 'No Specialty' },
      }),
    ).rejects.toThrow(ProfileInvalidError);
    expect(userCreate).not.toHaveBeenCalled();
  });

  it('maps a P2002 unique violation to EmailTakenError', async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const tx = {
      user: { create: jest.fn().mockRejectedValue(p2002) },
    } as unknown as Prisma.TransactionClient;
    const db = {
      $transaction: <T>(work: (txClient: Prisma.TransactionClient) => Promise<T>) => work(tx),
    };
    const service = new UsersService(
      db as never,
      {
        hash: jest.fn().mockResolvedValue('h'),
      } as never,
    );
    await expect(
      service.provisionAccount({
        role: 'PATIENT',
        email: 'dupe@test.com',
        password: 'LongEnough1!',
        profile: { fullName: 'Du Pe', phone: '+1234567890' },
      }),
    ).rejects.toThrow(EmailTakenError);
  });

  it('treats SUSPENDED accounts as unusable and ACTIVE as usable', () => {
    const { service } = buildStubs();
    expect(() => service.requireActiveForVerification('ACTIVE')).not.toThrow();
    expect(() => service.requireActiveForVerification('SUSPENDED')).toThrow(AccountSuspendedError);
  });

  describe('provisionStaff & updateUserStatus (US4)', () => {
    const adminAuth = {
      userId: '11111111-1111-4111-8111-111111111111',
      role: 'ADMIN' as Role,
      tenantId: '99999999-9999-4999-8999-999999999999',
      sessionId: '22222222-2222-4222-8222-222222222222',
      jti: '33333333-3333-4333-8333-333333333333',
      exp: 9_999_999_999,
    };

    it('rejects SUPER_ADMIN and PATIENT roles on staff provisioning', async () => {
      const { service } = buildStubs();
      await expect(
        service.provisionStaff(adminAuth, {
          email: 'p@test.com',
          role: 'PATIENT' as unknown as 'ADMIN',
          firstName: 'Pat',
          lastName: 'User',
        }),
      ).rejects.toThrow(ProvisionRoleForbiddenError);

      await expect(
        service.provisionStaff(adminAuth, {
          email: 'sa@test.com',
          role: 'SUPER_ADMIN' as unknown as 'ADMIN',
          firstName: 'Super',
          lastName: 'Admin',
        }),
      ).rejects.toThrow(ProvisionRoleForbiddenError);
    });

    it('generates a 16-char temporaryPassword and sets mustChangePassword=true when password omitted', async () => {
      const { service, userCreate } = buildStubs();
      userCreate.mockResolvedValue({
        id: '44444444-4444-4444-8444-444444444444',
        tenantId: adminAuth.tenantId,
        email: 'rec@test.com',
        role: 'RECEPTIONIST',
        status: 'ACTIVE',
        mustChangePassword: true,
        firstName: 'Lina',
        lastName: 'Mansour',
        fullName: 'Lina Mansour',
        phone: '+966500000010',
        doctorProfile: null,
      });

      const created = await service.provisionStaff(adminAuth, {
        email: 'rec@test.com',
        role: 'RECEPTIONIST',
        firstName: 'Lina',
        lastName: 'Mansour',
        phone: '+966500000010',
      });

      expect(created.mustChangePassword).toBe(true);
      expect(created.temporaryPassword).toBeDefined();
      expect(created.temporaryPassword?.length).toBeGreaterThanOrEqual(16);
      expect(userCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenantId: adminAuth.tenantId,
            mustChangePassword: true,
            firstName: 'Lina',
            lastName: 'Mansour',
            fullName: 'Lina Mansour',
          }),
        }),
      );
    });

    it('refuses self-suspension with CannotSuspendSelfError', async () => {
      const { service } = buildStubs();
      await expect(
        service.updateUserStatus(adminAuth, adminAuth.userId, 'SUSPENDED'),
      ).rejects.toThrow(CannotSuspendSelfError);
    });
  });
});
