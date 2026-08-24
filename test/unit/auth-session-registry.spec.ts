import { Prisma } from '@prisma/client';

import { SessionRegistryService } from '../../src/modules/auth/session-registry.service';

interface TxStub {
  authSession: { create: jest.Mock };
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
    authSession: { create: jest.fn() },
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
    it('creates the AuthSession and the first ACTIVE record in ONE transaction', async () => {
      tx.authSession.create.mockResolvedValue({ id: SESSION_ID });
      tx.renewalCredential.create.mockResolvedValue({ id: RECORD_ID });

      const result = await service.openSession(USER_ID, SESSION_ID, RECORD_ID, DIGEST, EXPIRES_AT);

      expect(result).toEqual({ sessionId: SESSION_ID, recordId: RECORD_ID });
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

    it("maps affected rows 0 → 'REPLAY' plus a lineage-wide REVOKED update", async () => {
      tx.renewalCredential.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({
        count: 2,
      });
      tx.renewalCredential.findUnique.mockResolvedValue({ sessionId: SESSION_ID });

      const outcome = await service.rotate(RECORD_ID, REPLACEMENT);

      expect(outcome).toBe('REPLAY');
      expect(tx.renewalCredential.updateMany).toHaveBeenNthCalledWith(2, {
        where: { sessionId: SESSION_ID, status: { in: ['ACTIVE', 'ROTATED'] } },
        data: { status: 'REVOKED' },
      });
      expect(tx.renewalCredential.create).not.toHaveBeenCalled();
    });

    it("treats an unknown presented record as 'REPLAY' without a lineage update", async () => {
      tx.renewalCredential.updateMany.mockResolvedValueOnce({ count: 0 });
      tx.renewalCredential.findUnique.mockResolvedValue(null);

      const outcome = await service.rotate(RECORD_ID, REPLACEMENT);

      expect(outcome).toBe('REPLAY');
      expect(tx.renewalCredential.updateMany).toHaveBeenCalledTimes(1);
    });
  });
});
