import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma, type AccountStatus, type PrismaClient, type Role } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateStaffUserDto } from './dto/create-staff-user.dto';
import type { ListUsersQueryDto } from './dto/list-users.query-dto';
import {
  AccountSuspendedError,
  CannotSuspendSelfError,
  EmailTakenError,
  PasswordPolicyError,
  ProfileInvalidError,
  ProvisionRoleForbiddenError,
  RoleInvalidError,
  UserNotFoundError,
} from './errors';
import { buildFullName, splitFullName } from './name-sync';
import { PasswordHashService } from './password-hash.service';

export type UsersDb = {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  user?: Pick<PrismaClient['user'], 'findMany' | 'count' | 'findFirst'>;
};

export interface PasswordHasher {
  hash(plaintext: string): Promise<string>;
}

export interface ProvisionAccountInput {
  tenantId?: string | null;
  email: string;
  password: string;
  role: Role;
  mustChangePassword?: boolean;
  profile?: {
    firstName?: string;
    lastName?: string;
    fullName?: string;
    phone?: string;
    specialty?: string;
  };
}

export interface TenantUserSummary {
  readonly id: string;
  readonly tenantId: string | null;
  readonly email: string;
  readonly role: Role;
  readonly status: AccountStatus;
  readonly mustChangePassword: boolean;
  readonly firstName: string;
  readonly lastName: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly specialty: string | null;
}

const ROLES: ReadonlySet<string> = new Set<Role>([
  'SUPER_ADMIN',
  'ADMIN',
  'DOCTOR',
  'RECEPTIONIST',
  'PATIENT',
]);
const STAFF_ROLES: ReadonlySet<string> = new Set<string>(['ADMIN', 'DOCTOR', 'RECEPTIONIST']);
const MIN_PASSWORD_LENGTH = 8;

function canonicalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function generateTemporaryPassword(): string {
  // 16-character strong URL-safe random temporary password
  return randomBytes(12).toString('base64url');
}

@Injectable()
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

    if (typeof input.password !== 'string' || input.password.length < MIN_PASSWORD_LENGTH) {
      throw new PasswordPolicyError();
    }

    this.assertProfileComplete(role, input.profile);

    const email = canonicalizeEmail(input.email);
    const passwordHash = await this.hasher.hash(input.password);

    const resolvedName =
      input.profile?.firstName !== undefined || input.profile?.lastName !== undefined
        ? {
            firstName: (input.profile.firstName ?? '').trim(),
            lastName: (input.profile.lastName ?? '').trim(),
            fullName: buildFullName(
              input.profile.firstName ?? '',
              input.profile.lastName ?? '',
            ),
          }
        : input.profile?.fullName
          ? splitFullName(input.profile.fullName)
          : {
              firstName: email.split('@')[0] ?? '',
              lastName: '',
              fullName: email.split('@')[0] ?? '',
            };
    const phone = input.profile?.phone?.trim() || null;

    try {
      return await (executor ?? this.db).$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            tenantId: role === 'SUPER_ADMIN' ? null : (input.tenantId ?? null),
            email,
            passwordHash,
            role,
            mustChangePassword: input.mustChangePassword ?? false,
            firstName: resolvedName.firstName,
            lastName: resolvedName.lastName,
            fullName: resolvedName.fullName,
            phone,
            ...(role === 'PATIENT'
              ? {
                  patientProfile: {
                    create: {
                      fullName: input.profile!.fullName ?? resolvedName.fullName,
                      phone: input.profile!.phone!,
                    },
                  },
                }
              : {}),
            ...(role === 'DOCTOR'
              ? {
                  doctorProfile: {
                    create: {
                      fullName: input.profile!.fullName ?? resolvedName.fullName,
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

  async provisionStaff(
    auth: AuthContext,
    input: CreateStaffUserDto,
  ): Promise<TenantUserSummary & { temporaryPassword?: string }> {
    const tenantId = requireTenantId(auth);
    if (!STAFF_ROLES.has(input.role)) {
      throw new ProvisionRoleForbiddenError(String(input.role));
    }
    if (input.role === 'DOCTOR' && !input.specialty?.trim()) {
      throw new ProfileInvalidError('DOCTOR');
    }

    const email = canonicalizeEmail(input.email);
    const firstName = input.firstName.trim();
    const lastName = input.lastName.trim();
    const fullName = buildFullName(firstName, lastName);
    const phone = input.phone?.trim() || null;
    const specialty = input.specialty?.trim() || null;

    const generated = input.password === undefined ? generateTemporaryPassword() : undefined;
    const plaintextPassword = input.password ?? generated!;
    if (plaintextPassword.length < MIN_PASSWORD_LENGTH) {
      throw new PasswordPolicyError();
    }
    const mustChangePassword = generated !== undefined;
    const passwordHash = await this.hasher.hash(plaintextPassword);

    try {
      const created = await this.db.$transaction(async (tx) => {
        return tx.user.create({
          data: {
            tenantId,
            email,
            passwordHash,
            role: input.role,
            status: 'ACTIVE',
            mustChangePassword,
            firstName,
            lastName,
            fullName,
            phone,
            ...(input.role === 'DOCTOR'
              ? {
                  doctorProfile: {
                    create: {
                      firstName,
                      lastName,
                      fullName,
                      phone,
                      specialty: specialty!,
                    },
                  },
                }
              : {}),
          },
          select: {
            id: true,
            tenantId: true,
            email: true,
            role: true,
            status: true,
            mustChangePassword: true,
            firstName: true,
            lastName: true,
            fullName: true,
            phone: true,
            doctorProfile: { select: { specialty: true } },
          },
        });
      });

      return {
        id: created.id,
        tenantId: created.tenantId,
        email: created.email,
        role: created.role,
        status: created.status,
        mustChangePassword: created.mustChangePassword,
        firstName: created.firstName,
        lastName: created.lastName,
        fullName: created.fullName,
        phone: created.phone,
        specialty: created.doctorProfile?.specialty ?? null,
        ...(generated !== undefined ? { temporaryPassword: generated } : {}),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new EmailTakenError(email);
      }
      throw error;
    }
  }

  async listTenantUsers(
    auth: AuthContext,
    query: ListUsersQueryDto,
  ): Promise<{
    readonly items: readonly TenantUserSummary[];
    readonly meta: {
      readonly page: number;
      readonly limit: number;
      readonly total: number;
      readonly totalPages: number;
    };
  }> {
    const tenantId = requireTenantId(auth);
    const where: Prisma.UserWhereInput = {
      tenantId,
      ...(query.role !== undefined ? { role: query.role } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.search && query.search.length > 0
        ? {
            OR: [
              { email: { contains: query.search, mode: 'insensitive' } },
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { fullName: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.db.user!.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
        select: {
          id: true,
          tenantId: true,
          email: true,
          role: true,
          status: true,
          mustChangePassword: true,
          firstName: true,
          lastName: true,
          fullName: true,
          phone: true,
          createdAt: true,
          doctorProfile: { select: { specialty: true } },
        },
      }),
      this.db.user!.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        tenantId: row.tenantId,
        email: row.email,
        role: row.role,
        status: row.status,
        mustChangePassword: row.mustChangePassword,
        firstName: row.firstName,
        lastName: row.lastName,
        fullName: row.fullName,
        phone: row.phone,
        specialty: row.doctorProfile?.specialty ?? null,
      })),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async updateUserStatus(
    auth: AuthContext,
    userId: string,
    status: 'ACTIVE' | 'SUSPENDED',
  ): Promise<TenantUserSummary> {
    const tenantId = requireTenantId(auth);
    if (userId === auth.userId && status === 'SUSPENDED') {
      throw new CannotSuspendSelfError();
    }

    return this.db.$transaction(async (tx) => {
      const existing = await tx.user.findFirst({
        where: { id: userId, tenantId },
        select: { id: true },
      });
      if (existing === null) {
        throw new UserNotFoundError(userId);
      }

      const now = new Date();
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          status,
          ...(status === 'SUSPENDED' ? { sessionsInvalidBefore: now } : {}),
        },
        select: {
          id: true,
          tenantId: true,
          email: true,
          role: true,
          status: true,
          mustChangePassword: true,
          firstName: true,
          lastName: true,
          fullName: true,
          phone: true,
          doctorProfile: { select: { specialty: true } },
        },
      });

      if (status === 'SUSPENDED') {
        await tx.authSession.deleteMany({ where: { userId } });
      }

      return {
        id: updated.id,
        tenantId: updated.tenantId,
        email: updated.email,
        role: updated.role,
        status: updated.status,
        mustChangePassword: updated.mustChangePassword,
        firstName: updated.firstName,
        lastName: updated.lastName,
        fullName: updated.fullName,
        phone: updated.phone,
        specialty: updated.doctorProfile?.specialty ?? null,
      };
    });
  }

  async assertUserInTenant(tenantId: string, userId: string): Promise<void> {
    const user = await this.db.user?.findFirst({
      where: { id: userId, tenantId },
      select: { id: true },
    });
    if (!user) {
      throw new UserNotFoundError(userId);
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
