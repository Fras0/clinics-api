import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

import { ResetTokenInvalidError } from '../../src/modules/auth/errors';
import { PasswordResetService } from '../../src/modules/auth/password-reset.service';

function makeDb() {
  const tx = {
    passwordResetToken: {
      deleteMany: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
    user: {
      update: jest.fn(),
    },
    authSession: {
      deleteMany: jest.fn(),
    },
  };
  const db = {
    $transaction: jest.fn(async <T>(work: (txClient: Prisma.TransactionClient) => Promise<T>) =>
      work(tx as unknown as Prisma.TransactionClient),
    ),
  };
  return { tx, db };
}

describe('PasswordResetService (unit)', () => {
  const hasher = { hash: jest.fn().mockResolvedValue('new-password-hash') };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('issueToken deletes prior tokens, persists SHA-256 digest with 30-min expiry, and returns raw token', async () => {
    const { tx, db } = makeDb();
    tx.passwordResetToken.deleteMany.mockResolvedValue({ count: 1 });
    tx.passwordResetToken.create.mockResolvedValue({ id: 'tok-1' });

    const service = new PasswordResetService(
      db as unknown as ConstructorParameters<typeof PasswordResetService>[0],
      hasher,
    );

    const before = Date.now();
    const result = await service.issueToken('11111111-1111-4111-8111-111111111111');
    const after = Date.now();

    expect(result.userId).toBe('11111111-1111-4111-8111-111111111111');
    expect(result.resetToken.length).toBeGreaterThanOrEqual(32);
    expect(result.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 29 * 60_000);
    expect(result.expiresAt.getTime()).toBeLessThanOrEqual(after + 31 * 60_000);

    const expectedDigest = createHash('sha256').update(result.resetToken, 'utf8').digest('hex');
    expect(tx.passwordResetToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: '11111111-1111-4111-8111-111111111111' },
    });
    expect(tx.passwordResetToken.create).toHaveBeenCalledWith({
      data: {
        userId: '11111111-1111-4111-8111-111111111111',
        tokenDigest: expectedDigest,
        expiresAt: result.expiresAt,
      },
    });
  });

  it('resetPassword rejects unknown, expired, or suspended-user/tenant tokens', async () => {
    const { tx, db } = makeDb();
    const service = new PasswordResetService(
      db as unknown as ConstructorParameters<typeof PasswordResetService>[0],
      hasher,
    );

    tx.passwordResetToken.findUnique.mockResolvedValueOnce(null);
    await expect(service.resetPassword('missing-token', 'NewStrong123!')).rejects.toThrow(
      ResetTokenInvalidError,
    );

    tx.passwordResetToken.findUnique.mockResolvedValueOnce({
      id: 'tok-expired',
      userId: 'u-1',
      expiresAt: new Date(Date.now() - 1000),
      user: { status: 'ACTIVE', role: 'DOCTOR', tenant: { status: 'ACTIVE' } },
    });
    await expect(service.resetPassword('expired-token', 'NewStrong123!')).rejects.toThrow(
      ResetTokenInvalidError,
    );

    tx.passwordResetToken.findUnique.mockResolvedValueOnce({
      id: 'tok-suspended-tenant',
      userId: 'u-1',
      expiresAt: new Date(Date.now() + 60_000),
      user: { status: 'ACTIVE', role: 'DOCTOR', tenant: { status: 'SUSPENDED' } },
    });
    await expect(service.resetPassword('suspended-tenant-token', 'NewStrong123!')).rejects.toThrow(
      ResetTokenInvalidError,
    );
  });

  it('resetPassword updates hash, clears mustChangePassword, advances sessionsInvalidBefore, deletes token and AuthSessions', async () => {
    const { tx, db } = makeDb();
    tx.passwordResetToken.findUnique.mockResolvedValue({
      id: 'tok-valid',
      userId: '11111111-1111-4111-8111-111111111111',
      expiresAt: new Date(Date.now() + 60_000),
      user: { status: 'ACTIVE', role: 'DOCTOR', tenant: { status: 'ACTIVE' } },
    });

    const service = new PasswordResetService(
      db as unknown as ConstructorParameters<typeof PasswordResetService>[0],
      hasher,
    );

    const res = await service.resetPassword('raw-valid-token', 'NewStrong123!');
    expect(res).toEqual({ passwordReset: true });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: '11111111-1111-4111-8111-111111111111' },
      data: {
        passwordHash: 'new-password-hash',
        mustChangePassword: false,
        sessionsInvalidBefore: expect.any(Date),
      },
    });
    expect(tx.passwordResetToken.delete).toHaveBeenCalledWith({
      where: { id: 'tok-valid' },
    });
    expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
      where: { userId: '11111111-1111-4111-8111-111111111111' },
    });
  });
});
