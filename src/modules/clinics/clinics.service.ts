import { Injectable } from '@nestjs/common';
import { Prisma, type Clinic } from '@prisma/client';

import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { buildPage, toSkipTake, type Page } from '../../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateClinicDto } from './dto/create-clinic.dto';
import type { ListClinicsQueryDto } from './dto/list-clinics.query-dto';
import type { UpdateClinicDto } from './dto/update-clinic.dto';
import { ClinicNameTakenError, ClinicNotFoundError } from './errors';

export interface ClinicView {
  readonly id: string;
  readonly name: string;
  readonly addressLine: string;
  readonly phone: string;
  readonly timezone: string;
  readonly isActive: boolean;
}

export type CreateClinicInput = CreateClinicDto;
export type UpdateClinicInput = UpdateClinicDto;
export type ListClinicsQuery = ListClinicsQueryDto;

function toView(row: Clinic): ClinicView {
  return {
    id: row.id,
    name: row.name,
    addressLine: row.addressLine,
    phone: row.phone,
    timezone: row.timezone,
    isActive: row.isActive,
  };
}

@Injectable()
export class ClinicsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateClinicInput, actor: AuthContext): Promise<ClinicView> {
    void actor;
    try {
      const created = await this.prisma.clinic.create({
        data: {
          name: input.name,
          addressLine: input.addressLine,
          phone: input.phone,
          timezone: input.timezone,
          updatedAt: new Date(),
        },
      });
      return toView(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ClinicNameTakenError();
      }
      throw error;
    }
  }

  async update(clinicId: string, input: UpdateClinicInput): Promise<ClinicView> {
    await this.getById(clinicId);
    try {
      const updated = await this.prisma.clinic.update({
        where: { id: clinicId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.addressLine !== undefined ? { addressLine: input.addressLine } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      return toView(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ClinicNameTakenError();
      }
      throw error;
    }
  }

  async list(query: ListClinicsQuery): Promise<Page<ClinicView>> {
    const where = query.includeInactive ? {} : { isActive: true };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      this.prisma.clinic.findMany({
        where,
        orderBy: { name: 'asc' },
        skip,
        take,
      }),
      this.prisma.clinic.count({ where }),
    ]);
    return buildPage(rows.map(toView), query.page, query.pageSize, total);
  }

  async getById(clinicId: string): Promise<ClinicView> {
    const row = await this.prisma.clinic.findUnique({ where: { id: clinicId } });
    if (!row) {
      throw new ClinicNotFoundError();
    }
    return toView(row);
  }

  /** Booking path: clinic must exist and be active. */
  async requireActive(clinicId: string): Promise<ClinicView> {
    const view = await this.getById(clinicId);
    if (!view.isActive) {
      throw new ClinicNotFoundError();
    }
    return view;
  }
}
