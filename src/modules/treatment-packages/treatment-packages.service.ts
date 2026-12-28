import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateTreatmentPackageDto } from './dto/create-treatment-package.dto';
import type { UpdateTreatmentPackageDto } from './dto/update-treatment-package.dto';
import { TreatmentPackageNotFoundError, TreatmentPackageTitleTakenError } from './errors';

export type TreatmentPackagesDb = Pick<PrismaClient, 'treatmentPackage'>;

export interface TreatmentPackageView {
  readonly id: string;
  readonly title: string;
  readonly sessions: number;
  readonly cost: string;
  readonly iconName: string;
  readonly colorHex: string;
  readonly features: readonly string[];
  readonly isPopular: boolean;
  readonly isActive: boolean;
  readonly activePatientsCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

@Injectable()
export class TreatmentPackagesService {
  constructor(@Inject(PrismaService) private readonly db: TreatmentPackagesDb) {}

  async list(
    auth: AuthContext,
    includeInactive = false,
  ): Promise<{ readonly items: readonly TreatmentPackageView[] }> {
    const tenantId = requireTenantId(auth);
    const allowInactive = includeInactive && auth.role === 'ADMIN';
    const rows = await this.db.treatmentPackage.findMany({
      where: {
        tenantId,
        ...(allowInactive ? {} : { isActive: true }),
      },
      orderBy: [{ isPopular: 'desc' }, { sessions: 'asc' }],
    });

    const counts = await this.getActivePatientsCounts(
      tenantId,
      rows.map((r) => r.id),
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        sessions: row.sessions,
        cost: row.cost.toFixed(2),
        iconName: row.iconName,
        colorHex: row.colorHex,
        features: row.features,
        isPopular: row.isPopular,
        isActive: row.isActive,
        activePatientsCount: counts.get(row.id) ?? 0,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
    };
  }

  async create(auth: AuthContext, input: CreateTreatmentPackageDto): Promise<TreatmentPackageView> {
    const tenantId = requireTenantId(auth);
    const title = input.title.trim();
    try {
      const created = await this.db.treatmentPackage.create({
        data: {
          tenantId,
          title,
          sessions: input.sessions,
          cost: new Prisma.Decimal(input.cost.toFixed(2)),
          iconName: input.iconName.trim(),
          colorHex: input.colorHex.trim(),
          features: input.features.map((f) => f.trim()),
          isPopular: input.isPopular ?? false,
          isActive: true,
        },
      });
      return {
        id: created.id,
        title: created.title,
        sessions: created.sessions,
        cost: created.cost.toFixed(2),
        iconName: created.iconName,
        colorHex: created.colorHex,
        features: created.features,
        isPopular: created.isPopular,
        isActive: created.isActive,
        activePatientsCount: 0,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new TreatmentPackageTitleTakenError(title);
      }
      throw error;
    }
  }

  async update(
    auth: AuthContext,
    packageId: string,
    input: UpdateTreatmentPackageDto,
  ): Promise<TreatmentPackageView> {
    const tenantId = requireTenantId(auth);
    if (
      input.title === undefined &&
      input.sessions === undefined &&
      input.cost === undefined &&
      input.iconName === undefined &&
      input.colorHex === undefined &&
      input.features === undefined &&
      input.isPopular === undefined &&
      input.isActive === undefined
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_ERROR',
        message: 'At least one field must be provided',
      });
    }

    const existing = await this.db.treatmentPackage.findFirst({
      where: { id: packageId, tenantId },
      select: { id: true },
    });
    if (existing === null) {
      throw new TreatmentPackageNotFoundError(packageId);
    }

    try {
      const updated = await this.db.treatmentPackage.update({
        where: { id: packageId },
        data: {
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.sessions !== undefined ? { sessions: input.sessions } : {}),
          ...(input.cost !== undefined
            ? { cost: new Prisma.Decimal(input.cost.toFixed(2)) }
            : {}),
          ...(input.iconName !== undefined ? { iconName: input.iconName.trim() } : {}),
          ...(input.colorHex !== undefined ? { colorHex: input.colorHex.trim() } : {}),
          ...(input.features !== undefined
            ? { features: input.features.map((f) => f.trim()) }
            : {}),
          ...(input.isPopular !== undefined ? { isPopular: input.isPopular } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      const counts = await this.getActivePatientsCounts(tenantId, [updated.id]);
      return {
        id: updated.id,
        title: updated.title,
        sessions: updated.sessions,
        cost: updated.cost.toFixed(2),
        iconName: updated.iconName,
        colorHex: updated.colorHex,
        features: updated.features,
        isPopular: updated.isPopular,
        isActive: updated.isActive,
        activePatientsCount: counts.get(updated.id) ?? 0,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new TreatmentPackageTitleTakenError(input.title ?? packageId);
      }
      throw error;
    }
  }

  async remove(
    auth: AuthContext,
    packageId: string,
  ): Promise<{ readonly id: string; readonly action: 'deleted' | 'deactivated' }> {
    const tenantId = requireTenantId(auth);
    const existing = await this.db.treatmentPackage.findFirst({
      where: { id: packageId, tenantId },
      select: { id: true },
    });
    if (existing === null) {
      throw new TreatmentPackageNotFoundError(packageId);
    }

    const refs = await this.countReferences(tenantId, packageId);
    if (refs > 0) {
      await this.db.treatmentPackage.update({
        where: { id: packageId },
        data: { isActive: false },
      });
      return { id: packageId, action: 'deactivated' };
    }

    await this.db.treatmentPackage.delete({ where: { id: packageId } });
    return { id: packageId, action: 'deleted' };
  }

  /** Pluggable hook returning active patient counts (returns 0 prior to Phase 4). */
  async getActivePatientsCounts(
    _tenantId: string,
    packageIds: readonly string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const id of packageIds) {
      map.set(id, 0);
    }
    return map;
  }

  /** Pluggable hook returning reference count (returns 0 prior to Phase 4). */
  async countReferences(tenantId: string, packageId: string): Promise<number> {
    void tenantId;
    void packageId;
    return 0;
  }
}
