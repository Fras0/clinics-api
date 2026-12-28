import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type AccountStatus, type Role, type TenantStatus } from '@prisma/client';

import { ForbiddenAccessError } from '../auth/errors';
import { PasswordResetService, type IssuedResetToken } from '../auth/password-reset.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildFullName } from '../users/name-sync';
import { PasswordHashService } from '../users/password-hash.service';
import { UserNotFoundError } from '../users/errors';
import type { CreateTenantDto } from './dto/create-tenant.dto';
import type { ListTenantsQueryDto } from './dto/list-tenants.query-dto';
import type { UpdateTenantDto } from './dto/update-tenant.dto';
import { TenantNotFoundError, TenantSlugTakenError } from './errors';

export interface TenantSummary {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly status: TenantStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreateTenantResult {
  readonly tenant: TenantSummary;
  readonly admin: {
    readonly id: string;
    readonly email: string;
    readonly role: Role;
    readonly firstName: string;
    readonly lastName: string;
    readonly fullName: string;
    readonly phone: string | null;
    readonly status: AccountStatus;
  };
}

export interface TenantsListResult {
  readonly items: readonly TenantSummary[];
  readonly meta: {
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly totalPages: number;
  };
}

export interface TenantsDb {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  tenant: {
    findMany(args: Prisma.TenantFindManyArgs): Promise<TenantSummary[]>;
    count(args: Prisma.TenantCountArgs): Promise<number>;
    findUnique(args: Prisma.TenantFindUniqueArgs): Promise<TenantSummary | null>;
  };
  user?: {
    findFirst(args: Prisma.UserFindFirstArgs): Promise<{ id: string; role: Role } | null>;
  };
}

export interface TenantsPasswordHasher {
  hash(plaintext: string): Promise<string>;
}

@Injectable()
export class TenantsService {
  constructor(
    @Inject(PrismaService) private readonly db: TenantsDb,
    @Inject(PasswordHashService) private readonly hasher: TenantsPasswordHasher,
    private readonly passwordReset?: PasswordResetService,
  ) {}

  async createTenant(input: CreateTenantDto): Promise<CreateTenantResult> {
    const slug = input.slug.trim().toLowerCase();
    const name = input.name.trim();
    const adminEmail = input.admin.email.trim().toLowerCase();
    const firstName = input.admin.firstName.trim();
    const lastName = input.admin.lastName.trim();
    const fullName = buildFullName(firstName, lastName);
    const phone = input.admin.phone?.trim() || null;
    const passwordHash = await this.hasher.hash(input.admin.password);

    try {
      return await this.db.$transaction(async (tx) => {
        const tenant = await tx.tenant.create({
          data: {
            slug,
            name,
            status: 'ACTIVE',
          },
        });
        const admin = await tx.user.create({
          data: {
            tenantId: tenant.id,
            email: adminEmail,
            passwordHash,
            role: 'ADMIN',
            status: 'ACTIVE',
            firstName,
            lastName,
            fullName,
            phone,
          },
          select: {
            id: true,
            email: true,
            role: true,
            status: true,
          },
        });
        return {
          tenant,
          admin: {
            ...admin,
            firstName,
            lastName,
            fullName,
            phone,
          },
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new TenantSlugTakenError(slug);
      }
      throw error;
    }
  }

  async listTenants(query: ListTenantsQueryDto): Promise<TenantsListResult> {
    const where: Prisma.TenantWhereInput = {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.search && query.search.length > 0
        ? {
            OR: [
              { slug: { contains: query.search, mode: 'insensitive' } },
              { name: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.db.tenant.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.db.tenant.count({ where }),
    ]);

    return {
      items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async getTenant(tenantId: string): Promise<TenantSummary> {
    const tenant = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (tenant === null) {
      throw new TenantNotFoundError(tenantId);
    }
    return tenant;
  }

  async updateTenant(tenantId: string, input: UpdateTenantDto): Promise<TenantSummary> {
    if (input.name === undefined && input.status === undefined) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_ERROR',
        message: 'At least one field (name or status) must be provided',
      });
    }

    return this.db.$transaction(async (tx) => {
      const existing = await tx.tenant.findUnique({ where: { id: tenantId } });
      if (existing === null) {
        throw new TenantNotFoundError(tenantId);
      }

      const updated = await tx.tenant.update({
        where: { id: tenantId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });

      if (input.status === 'SUSPENDED') {
        const now = new Date();
        await tx.user.updateMany({
          where: { tenantId },
          data: { sessionsInvalidBefore: now },
        });
        await tx.authSession.deleteMany({
          where: { user: { tenantId } },
        });
      }

      return updated;
    });
  }

  async issueAdminPasswordResetToken(
    tenantId: string,
    userId: string,
  ): Promise<IssuedResetToken> {
    const tenant = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (tenant === null) {
      throw new TenantNotFoundError(tenantId);
    }

    const user = await this.db.user?.findFirst({
      where: { id: userId, tenantId },
      select: { id: true, role: true },
    });
    if (!user) {
      throw new UserNotFoundError(userId);
    }
    if (user.role !== 'ADMIN') {
      throw new ForbiddenAccessError();
    }
    if (!this.passwordReset) {
      throw new Error('PasswordResetService is not configured');
    }
    return this.passwordReset.issueToken(user.id);
  }
}
