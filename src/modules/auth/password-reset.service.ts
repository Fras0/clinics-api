import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { PasswordHashService } from '../users/password-hash.service';
import { ResetTokenInvalidError } from './errors';

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export interface PasswordResetDb {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
}

export interface PasswordResetHasher {
  hash(plaintext: string): Promise<string>;
}

export interface IssuedResetToken {
  readonly userId: string;
  readonly resetToken: string;
  readonly expiresAt: Date;
}

@Injectable()
export class PasswordResetService {
  constructor(
    @Inject(PrismaService) private readonly db: PasswordResetDb,
    @Inject(PasswordHashService) private readonly hasher: PasswordResetHasher,
  ) {}

  async issueToken(userId: string): Promise<IssuedResetToken> {
    const resetToken = randomBytes(32).toString('base64url');
    const tokenDigest = sha256(resetToken);
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    await this.db.$transaction(async (tx) => {
      await tx.passwordResetToken.deleteMany({ where: { userId } });
      await tx.passwordResetToken.create({
        data: {
          userId,
          tokenDigest,
          expiresAt,
        },
      });
    });

    return { userId, resetToken, expiresAt };
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<{ passwordReset: true }> {
    const tokenDigest = sha256(rawToken);
    const passwordHash = await this.hasher.hash(newPassword);

    await this.db.$transaction(async (tx) => {
      const record = await tx.passwordResetToken.findUnique({
        where: { tokenDigest },
        include: {
          user: {
            select: {
              id: true,
              status: true,
              role: true,
              tenant: { select: { status: true } },
            },
          },
        },
      });

      const now = new Date();
      const tenantInactive =
        record !== null &&
        record.user.role !== 'SUPER_ADMIN' &&
        record.user.tenant?.status !== 'ACTIVE';

      if (
        record === null ||
        record.expiresAt.getTime() <= now.getTime() ||
        record.user.status !== 'ACTIVE' ||
        tenantInactive
      ) {
        throw new ResetTokenInvalidError();
      }

      await tx.user.update({
        where: { id: record.userId },
        data: {
          passwordHash,
          mustChangePassword: false,
          sessionsInvalidBefore: now,
        },
      });
      await tx.passwordResetToken.delete({ where: { id: record.id } });
      await tx.authSession.deleteMany({ where: { userId: record.userId } });
    });

    return { passwordReset: true };
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
