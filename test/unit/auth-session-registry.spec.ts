import { Prisma } from '@prisma/client';

import { SessionRegistryService } from '../../src/modules/auth/session-registry.service';

interface TxStub {
  authSession: {
    create: jest.Mock;
    deleteMany: jest.Mock;
  };
  renewalCredential: {
    create: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
    findUnique: jest.Mock;
    findUniqueOrThrow: jest.Mock;
  };
}

function makeTxStub(): TxStub {
  return {
    authSession: {
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    renewalCredential: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
  };
}

function makeDb(tx: TxStub) {
  const db = {
    $transaction: jest.fn(async <T>(work: (txClient: Prisma.TransactionClient) => Promise<T>) =>
      work(tx as unknown as Prisma.TransactionClient),
    ),
    renewalCredential: {
      findFirst: jest.fn(),
    },
  };
  return db as unknown as ConstructorParameters<typeof SessionRegistryService>[0];
}

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const RECORD_ID = '33333333-3333-4333-8333-333333333333';
const DIGEST = 'a'.repeat(64);
const EXPIRES_AT = new Date('2026-09-01T00:00:00.000Z');
const REPLACEMENT = {
  id: '44444444-4444-4444-8444-444444444444',
  digest: 'b'.repeat(64),
  expiresAt: new Date('2026-10-01T00:00:00.000Z'),
};

describe('SessionRegistryService (unit, stubbed TransactionClient)', () => {
  let tx: TxStub;
  let service: SessionRegistryService;

  beforeEach(() => {
    tx = makeTxStub();
    service = new SessionRegistryService(makeDb(tx));
  });

  describe('openSession', () => {
    it('prunes expired sessions and creates the AuthSession and first ACTIVE record in ONE transaction', async () => {
      tx.authSession.deleteMany.mockResolvedValue({ count: 0 });
      tx.authSession.create.mockResolvedValue({ id: SESSION_ID });
      tx.renewalCredential.create.mockResolvedValue({ id: RECORD_ID });

      const result = await service.openSession(USER_ID, SESSION_ID, RECORD_ID, DIGEST, EXPIRES_AT);

      expect(result).toEqual({ sessionId: SESSION_ID, recordId: RECORD_ID });
      expect(tx.authSession.deleteMany).toHaveBeenCalledTimes(1);
      expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: USER_ID,
          renewalCredentials: {
            none: { expiresAt: { gt: expect.any(Date) } },
          },
        },
      });
      expect(tx.authSession.create).toHaveBeenCalledTimes(1);
      expect(tx.authSession.create).toHaveBeenCalledWith({
        data: { id: SESSION_ID, userId: USER_ID },
      });
      expect(tx.renewalCredential.create).toHaveBeenCalledTimes(1);
      expect(tx.renewalCredential.create).toHaveBeenCalledWith({
        data: {
          id: RECORD_ID,
          sessionId: SESSION_ID,
          userId: USER_ID,
          tokenDigest: DIGEST,
          expiresAt: EXPIRES_AT,
        },
      });
    });
  });

  describe('findActiveByDigest', () => {
    it('returns the record matching the digest regardless of status (replay tripwire)', async () => {
      const record = { id: RECORD_ID, status: 'ROTATED' };
      (service['db'].renewalCredential.findFirst as jest.Mock).mockResolvedValue(record);

      expect(await service.findActiveByDigest(DIGEST)).toBe(record);
      expect(service['db'].renewalCredential.findFirst).toHaveBeenCalledWith({
        where: { tokenDigest: DIGEST },
      });
    });

    it('returns null when no record matches', async () => {
      (service['db'].renewalCredential.findFirst as jest.Mock).mockResolvedValue(null);
      expect(await service.findActiveByDigest(DIGEST)).toBeNull();
    });
  });

  describe('rotate', () => {
    it("maps affected rows 1 → 'ROTATED': marks consumed, inserts ACTIVE replacement, links superseding record", async () => {
      tx.renewalCredential.updateMany.mockResolvedValueOnce({ count: 1 });
      tx.renewalCredential.findUniqueOrThrow.mockResolvedValue({
        sessionId: SESSION_ID,
        userId: USER_ID,
      });
      tx.renewalCredential.create.mockResolvedValue({ id: REPLACEMENT.id });

      const outcome = await service.rotate(RECORD_ID, REPLACEMENT);

      expect(outcome).toBe('ROTATED');
      expect(tx.renewalCredential.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.renewalCredential.updateMany).toHaveBeenCalledWith({
        where: { id: RECORD_ID, status: 'ACTIVE' },
        data: {
          status: 'ROTATED',
          consumedAt: expect.any(Date),
        },
      });
      expect(tx.renewalCredential.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: RECORD_ID },
        select: { sessionId: true, userId: true },
      });
      expect(tx.renewalCredential.create).toHaveBeenCalledWith({
        data: {
          id: REPLACEMENT.id,
          sessionId: SESSION_ID,
          userId: USER_ID,
          tokenDigest: REPLACEMENT.digest,
          expiresAt: REPLACEMENT.expiresAt,
        },
      });
      expect(tx.renewalCredential.update).toHaveBeenCalledWith({
        where: { id: RECORD_ID },
        data: { supersededById: REPLACEMENT.id },
      });
    });

    it("maps affected rows 0 → 'REPLAY' and deletes the compromised AuthSession lineage", async () => {
      tx.renewalCredential.updateMany.mockResolvedValueOnce({ count: 0 });
      tx.renewalCredential.findUnique.mockResolvedValue({ sessionId: SESSION_ID });
      tx.authSession.deleteMany.mockResolvedValue({ count: 1 });

      const outcome = await service.rotate(RECORD_ID, REPLACEMENT);

      expect(outcome).toBe('REPLAY');
      expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
        where: { id: SESSION_ID },
      });
      expect(tx.renewalCredential.create).not.toHaveBeenCalled();
    });

    it("treats an unknown presented record as 'REPLAY' without a lineage deletion", async () => {
      tx.renewalCredential.updateMany.mockResolvedValueOnce({ count: 0 });
      tx.renewalCredential.findUnique.mockResolvedValue(null);

      const outcome = await service.rotate(RECORD_ID, REPLACEMENT);

      expect(outcome).toBe('REPLAY');
      expect(tx.authSession.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('revocation & cleanup', () => {
    it('revokeSession deletes the AuthSession row (cascading RenewalCredential)', async () => {
      tx.authSession.deleteMany.mockResolvedValue({ count: 1 });
      await service.revokeSession(SESSION_ID);
      expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
        where: { id: SESSION_ID },
      });
    });

    it('revokeAllSessionsForUser deletes all AuthSession rows for that user', async () => {
      tx.authSession.deleteMany.mockResolvedValue({ count: 2 });
      await service.revokeAllSessionsForUser(USER_ID);
      expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER_ID },
      });
    });

    it('revokeAllSessionsForTenant deletes all AuthSession rows for users in that tenant', async () => {
      const TENANT_ID = '99999999-9999-4999-8999-999999999999';
      tx.authSession.deleteMany.mockResolvedValue({ count: 5 });
      await service.revokeAllSessionsForTenant(TENANT_ID);
      expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
        where: { user: { tenantId: TENANT_ID } },
      });
    });
  });
});
