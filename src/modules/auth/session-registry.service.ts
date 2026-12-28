import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';

/**
 * Persistence port for the lineage registry (constitution II: PostgreSQL is the
 * system of record; multi-row writes run inside one transaction). Narrow on
 * purpose so unit specs can stub the transaction client.
 */
export interface SessionRegistryDb {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  renewalCredential: {
    findFirst(
      args: Prisma.RenewalCredentialFindFirstArgs,
    ): Promise<Prisma.RenewalCredentialGetPayload<Record<string, never>> | null>;
  };
}

export interface RotateReplacement {
  /** id of the replacement record — equals the new renewal proof's jti. */
  id: string;
  digest: string;
  expiresAt: Date;
}

/**
 * Owns AuthSession lineages and RenewalCredential lifecycle (data-model.md).
 * Rotation is a conditional UPDATE ... WHERE status='ACTIVE' inside a
 * transaction — exactly one concurrent winner; the deterministic loser takes
 * the replay path and revokes every record of the lineage (FR-005, no grace
 * window).
 */
@Injectable()
export class SessionRegistryService {
  constructor(
    @Inject(PrismaService)
    private readonly db: SessionRegistryDb,
  ) {}

  /**
   * Creates the session lineage row and its first ACTIVE renewal record in ONE
   * transaction. `sessionId` and `recordId` are caller-generated uuids — they
   * become the `sid` / renewal `jti` claims embedded in the signed proofs.
   */
  async openSession(
    userId: string,
    sessionId: string,
    recordId: string,
    renewalDigest: string,
    expiresAt: Date,
  ): Promise<{ sessionId: string; recordId: string }> {
    return this.db.$transaction(async (tx) => {
      await tx.authSession.deleteMany({
        where: {
          userId,
          renewalCredentials: {
            none: { expiresAt: { gt: new Date() } },
          },
        },
      });
      await tx.authSession.create({ data: { id: sessionId, userId } });
      await tx.renewalCredential.create({
        data: {
          id: recordId,
          sessionId,
          userId,
          tokenDigest: renewalDigest,
          expiresAt,
        },
      });
      return { sessionId, recordId };
    });
  }

  /**
   * Looks up a renewal record BY DIGEST regardless of status — rotated records
   * MUST stay discoverable so their next presentation can be recognized as
   * replay and trip the lineage-wide revocation (data-model.md state
   * transitions; research D8 retention rule).
   */
  async findActiveByDigest(digest: string) {
    return this.db.renewalCredential.findFirst({
      where: { tokenDigest: digest },
    });
  }

  async rotate(
    presentedRecordId: string,
    replacement: RotateReplacement,
  ): Promise<'ROTATED' | 'REPLAY'> {
    return this.db.$transaction(async (tx) => {
      // Arbitration point: exactly one concurrent caller sees count === 1.
      const consumed = await tx.renewalCredential.updateMany({
        where: { id: presentedRecordId, status: 'ACTIVE' },
        data: {
          status: 'ROTATED',
          consumedAt: new Date(),
        },
      });

      if (consumed.count === 1) {
        const presented = await tx.renewalCredential.findUniqueOrThrow({
          where: { id: presentedRecordId },
          select: { sessionId: true, userId: true },
        });
        await tx.renewalCredential.create({
          data: {
            id: replacement.id,
            sessionId: presented.sessionId,
            userId: presented.userId,
            tokenDigest: replacement.digest,
            expiresAt: replacement.expiresAt,
          },
        });
        await tx.renewalCredential.update({
          where: { id: presentedRecordId },
          data: { supersededById: replacement.id },
        });
        return 'ROTATED';
      }

      const presented = await tx.renewalCredential.findUnique({
        where: { id: presentedRecordId },
        select: { sessionId: true },
      });
      if (presented !== null) {
        await tx.authSession.deleteMany({
          where: { id: presented.sessionId },
        });
      }
      return 'REPLAY';
    });
  }

  /** Deletes one session lineage (cascading its renewal credentials). Other sessions stay untouched. */
  async revokeSession(sessionId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.authSession.deleteMany({
        where: { id: sessionId },
      });
    });
  }

  /** Deletes every AuthSession row (cascading RenewalCredential) for the user. */
  async revokeAllSessionsForUser(userId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.authSession.deleteMany({
        where: { userId },
      });
    });
  }

  /** Deletes every AuthSession row (cascading RenewalCredential) for all users in a tenant. */
  async revokeAllSessionsForTenant(tenantId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.authSession.deleteMany({
        where: { user: { tenantId } },
      });
    });
  }
}
