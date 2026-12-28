import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateTherapyCategoryDto } from './dto/create-therapy-category.dto';
import type { UpdateTherapyCategoryDto } from './dto/update-therapy-category.dto';
import { TherapyCategoryNameTakenError, TherapyCategoryNotFoundError } from './errors';

export type TherapyCategoriesDb = Pick<PrismaClient, 'therapyCategory'>;

export interface TherapyCategoryView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly iconName: string;
  readonly isActive: boolean;
  readonly activePatientsCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

@Injectable()
export class TherapyCategoriesService {
  constructor(@Inject(PrismaService) private readonly db: TherapyCategoriesDb) {}

  async list(
    auth: AuthContext,
    includeInactive = false,
  ): Promise<{ readonly items: readonly TherapyCategoryView[] }> {
    const tenantId = requireTenantId(auth);
    const allowInactive = includeInactive && auth.role === 'ADMIN';
    const rows = await this.db.therapyCategory.findMany({
      where: {
        tenantId,
        ...(allowInactive ? {} : { isActive: true }),
      },
      orderBy: { name: 'asc' },
    });

    const counts = await this.getActivePatientsCounts(
      tenantId,
      rows.map((r) => r.id),
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        iconName: row.iconName,
        isActive: row.isActive,
        activePatientsCount: counts.get(row.id) ?? 0,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
    };
  }

  async create(auth: AuthContext, input: CreateTherapyCategoryDto): Promise<TherapyCategoryView> {
    const tenantId = requireTenantId(auth);
    const name = input.name.trim();
    try {
      const created = await this.db.therapyCategory.create({
        data: {
          tenantId,
          name,
          description: input.description.trim(),
          iconName: input.iconName.trim(),
          isActive: true,
        },
      });
      return {
        id: created.id,
        name: created.name,
        description: created.description,
        iconName: created.iconName,
        isActive: created.isActive,
        activePatientsCount: 0,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new TherapyCategoryNameTakenError(name);
      }
      throw error;
    }
  }

  async update(
    auth: AuthContext,
    categoryId: string,
    input: UpdateTherapyCategoryDto,
  ): Promise<TherapyCategoryView> {
    const tenantId = requireTenantId(auth);
    if (
      input.name === undefined &&
      input.description === undefined &&
      input.iconName === undefined &&
      input.isActive === undefined
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_ERROR',
        message: 'At least one field must be provided',
      });
    }

    const existing = await this.db.therapyCategory.findFirst({
      where: { id: categoryId, tenantId },
      select: { id: true },
    });
    if (existing === null) {
      throw new TherapyCategoryNotFoundError(categoryId);
    }

    try {
      const updated = await this.db.therapyCategory.update({
        where: { id: categoryId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description.trim() } : {}),
          ...(input.iconName !== undefined ? { iconName: input.iconName.trim() } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      const counts = await this.getActivePatientsCounts(tenantId, [updated.id]);
      return {
        id: updated.id,
        name: updated.name,
        description: updated.description,
        iconName: updated.iconName,
        isActive: updated.isActive,
        activePatientsCount: counts.get(updated.id) ?? 0,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new TherapyCategoryNameTakenError(input.name ?? categoryId);
      }
      throw error;
    }
  }

  async remove(
    auth: AuthContext,
    categoryId: string,
  ): Promise<{ readonly id: string; readonly action: 'deleted' | 'deactivated' }> {
    const tenantId = requireTenantId(auth);
    const existing = await this.db.therapyCategory.findFirst({
      where: { id: categoryId, tenantId },
      select: { id: true },
    });
    if (existing === null) {
      throw new TherapyCategoryNotFoundError(categoryId);
    }

    const refs = await this.countReferences(tenantId, categoryId);
    if (refs > 0) {
      await this.db.therapyCategory.update({
        where: { id: categoryId },
        data: { isActive: false },
      });
      return { id: categoryId, action: 'deactivated' };
    }

    await this.db.therapyCategory.delete({ where: { id: categoryId } });
    return { id: categoryId, action: 'deleted' };
  }

  /** Pluggable hook returning active patient counts (returns 0 prior to Phase 4). */
  async getActivePatientsCounts(
    _tenantId: string,
    categoryIds: readonly string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const id of categoryIds) {
      map.set(id, 0);
    }
    return map;
  }

  /** Pluggable hook returning reference count (returns 0 prior to Phase 4). */
  async countReferences(tenantId: string, categoryId: string): Promise<number> {
    void tenantId;
    void categoryId;
    return 0;
  }
}
