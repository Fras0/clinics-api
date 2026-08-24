import { Inject } from '@nestjs/common';
import { Prisma, type AccountStatus, type Role } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { PasswordHashService } from './password-hash.service';
import {
  AccountSuspendedError,
  EmailTakenError,
  PasswordPolicyError,
  ProfileInvalidError,
  RoleInvalidError,
} from './errors';

export interface UsersDb {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
}

export interface PasswordHasher {
  hash(plaintext: string): Promise<string>;
}

export interface ProvisionAccountInput {
  email: string;
  password: string;
  role: Role;
  profile?: {
    fullName?: string;
    phone?: string;
    specialty?: string;
  };
}

const ROLES: ReadonlySet<string> = new Set<Role>(['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT']);
const MIN_PASSWORD_LENGTH = 8;

function canonicalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly db: UsersDb,
    @Inject(PasswordHashService) private readonly hasher: PasswordHasher,
  ) {}

  async provisionAccount(
    input: ProvisionAccountInput,
    executor?: UsersDb,
  ): Promise<{ id: string; email: string; role: Role }> {
    if (typeof input.role !== 'string' || !ROLES.has(input.role)) {
      throw new RoleInvalidError(input.role);
    }
    const role = input.role;

    if (
      typeof input.password !== 'string' ||
      input.password.length < MIN_PASSWORD_LENGTH
    ) {
      throw new PasswordPolicyError();
    }

    this.assertProfileComplete(role, input.profile);

    const email = canonicalizeEmail(input.email);
    const passwordHash = await this.hasher.hash(input.password);

    try {
      return await (executor ?? this.db).$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email,
            passwordHash,
            role,
            ...(role === 'PATIENT'
              ? {
                  patientProfile: {
                    create: {
                      fullName: input.profile!.fullName!,
                      phone: input.profile!.phone!,
                    },
                  },
                }
              : {}),
            ...(role === 'DOCTOR'
              ? {
                  doctorProfile: {
                    create: {
                      fullName: input.profile!.fullName!,
                      specialty: input.profile!.specialty!,
                    },
                  },
                }
              : {}),
          },
          select: { id: true, email: true, role: true },
        });
        return created;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new EmailTakenError(email);
      }
      throw error;
    }
  }

  requireActiveForVerification(status: AccountStatus): void {
    if (status !== 'ACTIVE') {
      throw new AccountSuspendedError();
    }
  }

  private assertProfileComplete(role: Role, profile?: ProvisionAccountInput['profile']): void {
    if (role === 'PATIENT') {
      if (!profile?.fullName?.trim() || !profile.phone?.trim()) {
        throw new ProfileInvalidError(role);
      }
      return;
    }
    if (role === 'DOCTOR') {
      if (!profile?.fullName?.trim() || !profile.specialty?.trim()) {
        throw new ProfileInvalidError(role);
      }
    }
  }
}
