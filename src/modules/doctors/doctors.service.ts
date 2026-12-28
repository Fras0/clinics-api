import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type AccountStatus, type DoctorStatus } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { EmailTakenError } from '../users/errors';
import { buildFullName } from '../users/name-sync';
import { PasswordHashService } from '../users/password-hash.service';
import { generateTemporaryPassword } from '../users/users.service';
import { assertDoctorUpdateAllowed, currentIsoWeekUtcRange } from './doctor-workload';
import type { CreateDoctorDto } from './dto/create-doctor.dto';
import type { ListDoctorsQueryDto } from './dto/list-doctors.query-dto';
import type { UpdateDoctorDto } from './dto/update-doctor.dto';
import { DoctorHasFutureAppointmentsError, DoctorNotFoundError } from './errors';

export interface DoctorSummaryView {
  readonly id: string;
  readonly email: string;
  readonly accountStatus: AccountStatus;
  readonly firstName: string;
  readonly lastName: string;
  readonly fullName: string;
  readonly specialty: string;
  readonly phone: string | null;
  readonly bio: string | null;
  readonly status: DoctorStatus;
  readonly assignedPatientsCount: number;
  readonly sessionsThisWeekCount: number;
}

export interface AssignedPatientSummary {
  readonly patientId: string;
  readonly fullName: string;
  readonly phone: string;
}

export interface DoctorDetailView extends DoctorSummaryView {
  readonly assignedPatients?: readonly AssignedPatientSummary[];
}

@Injectable()
export class DoctorsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordHashService) private readonly hasher: PasswordHashService,
  ) {}

  async list(
    auth: AuthContext,
    query: ListDoctorsQueryDto,
  ): Promise<{
    readonly items: readonly DoctorSummaryView[];
    readonly meta: {
      readonly page: number;
      readonly limit: number;
      readonly total: number;
      readonly totalPages: number;
    };
  }> {
    const tenantId = requireTenantId(auth);

    const doctorProfileWhere: Prisma.DoctorProfileWhereInput = {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.specialty && query.specialty.length > 0
        ? { specialty: { contains: query.specialty, mode: 'insensitive' } }
        : {}),
      ...(query.search && query.search.length > 0
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { specialty: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const where: Prisma.UserWhereInput = {
      tenantId,
      role: 'DOCTOR',
      doctorProfile: { is: doctorProfileWhere },
      ...(query.clinicId !== undefined
        ? {
            workingWindows: {
              some: {
                tenantId,
                clinicId: query.clinicId,
              },
            },
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
        select: {
          id: true,
          email: true,
          status: true,
          doctorProfile: {
            select: {
              firstName: true,
              lastName: true,
              fullName: true,
              specialty: true,
              phone: true,
              bio: true,
              status: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    const doctorIds = rows.map((row) => row.id);
    const { assignedCounts, weeklyCounts } = await this.loadWorkloadCounts(tenantId, doctorIds);

    return {
      items: rows
        .filter((row) => row.doctorProfile !== null)
        .map((row) => ({
          id: row.id,
          email: row.email,
          accountStatus: row.status,
          firstName: row.doctorProfile!.firstName,
          lastName: row.doctorProfile!.lastName,
          fullName: row.doctorProfile!.fullName,
          specialty: row.doctorProfile!.specialty,
          phone: row.doctorProfile!.phone,
          bio: row.doctorProfile!.bio,
          status: row.doctorProfile!.status,
          assignedPatientsCount: assignedCounts.get(row.id) ?? 0,
          sessionsThisWeekCount: weeklyCounts.get(row.id) ?? 0,
        })),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async create(
    auth: AuthContext,
    input: CreateDoctorDto,
  ): Promise<DoctorSummaryView & { temporaryPassword?: string }> {
    const tenantId = requireTenantId(auth);
    const email = input.email.trim().toLowerCase();
    const firstName = input.firstName.trim();
    const lastName = input.lastName.trim();
    const fullName = buildFullName(firstName, lastName);
    const specialty = input.specialty.trim();
    const phone = input.phone?.trim() || null;
    const bio = input.bio?.trim() || null;
    const doctorStatus: DoctorStatus = input.status ?? 'ACTIVE';

    const generated = input.password === undefined ? generateTemporaryPassword() : undefined;
    const passwordHash = await this.hasher.hash(input.password ?? generated!);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        return tx.user.create({
          data: {
            tenantId,
            email,
            passwordHash,
            role: 'DOCTOR',
            status: 'ACTIVE',
            mustChangePassword: generated !== undefined,
            firstName,
            lastName,
            fullName,
            phone,
            doctorProfile: {
              create: {
                firstName,
                lastName,
                fullName,
                specialty,
                phone,
                bio,
                status: doctorStatus,
              },
            },
          },
          select: {
            id: true,
            email: true,
            status: true,
            doctorProfile: {
              select: {
                firstName: true,
                lastName: true,
                fullName: true,
                specialty: true,
                phone: true,
                bio: true,
                status: true,
              },
            },
          },
        });
      });

      return {
        id: created.id,
        email: created.email,
        accountStatus: created.status,
        firstName: created.doctorProfile!.firstName,
        lastName: created.doctorProfile!.lastName,
        fullName: created.doctorProfile!.fullName,
        specialty: created.doctorProfile!.specialty,
        phone: created.doctorProfile!.phone,
        bio: created.doctorProfile!.bio,
        status: created.doctorProfile!.status,
        assignedPatientsCount: 0,
        sessionsThisWeekCount: 0,
        ...(generated !== undefined ? { temporaryPassword: generated } : {}),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new EmailTakenError(email);
      }
      throw error;
    }
  }

  async getById(auth: AuthContext, doctorId: string): Promise<DoctorDetailView> {
    const tenantId = requireTenantId(auth);
    const doctor = await this.prisma.user.findFirst({
      where: { id: doctorId, tenantId, role: 'DOCTOR', doctorProfile: { isNot: null } },
      select: {
        id: true,
        email: true,
        status: true,
        doctorProfile: {
          select: {
            firstName: true,
            lastName: true,
            fullName: true,
            specialty: true,
            phone: true,
            bio: true,
            status: true,
          },
        },
      },
    });
    if (doctor === null || doctor.doctorProfile === null) {
      throw new DoctorNotFoundError(doctorId);
    }

    const { assignedCounts, weeklyCounts } = await this.loadWorkloadCounts(tenantId, [doctor.id]);

    const base: DoctorSummaryView = {
      id: doctor.id,
      email: doctor.email,
      accountStatus: doctor.status,
      firstName: doctor.doctorProfile.firstName,
      lastName: doctor.doctorProfile.lastName,
      fullName: doctor.doctorProfile.fullName,
      specialty: doctor.doctorProfile.specialty,
      phone: doctor.doctorProfile.phone,
      bio: doctor.doctorProfile.bio,
      status: doctor.doctorProfile.status,
      assignedPatientsCount: assignedCounts.get(doctor.id) ?? 0,
      sessionsThisWeekCount: weeklyCounts.get(doctor.id) ?? 0,
    };

    if (auth.role === 'PATIENT') {
      return base;
    }

    const patientRows = await this.prisma.appointment.findMany({
      where: {
        tenantId,
        doctorId: doctor.id,
        status: { not: 'CANCELLED' },
      },
      distinct: ['patientId'],
      select: {
        patientId: true,
        patient: {
          select: {
            fullName: true,
            phone: true,
            patientProfile: { select: { fullName: true, phone: true } },
          },
        },
      },
    });

    return {
      ...base,
      assignedPatients: patientRows.map((row) => ({
        patientId: row.patientId,
        fullName: row.patient.patientProfile?.fullName ?? row.patient.fullName,
        phone: row.patient.patientProfile?.phone ?? row.patient.phone ?? '',
      })),
    };
  }

  async update(
    auth: AuthContext,
    doctorId: string,
    input: UpdateDoctorDto,
  ): Promise<DoctorSummaryView> {
    const tenantId = requireTenantId(auth);
    if (
      input.firstName === undefined &&
      input.lastName === undefined &&
      input.specialty === undefined &&
      input.phone === undefined &&
      input.bio === undefined &&
      input.status === undefined
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_ERROR',
        message: 'At least one doctor profile field must be provided',
      });
    }

    assertDoctorUpdateAllowed(auth, doctorId, input);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findFirst({
        where: { id: doctorId, tenantId, role: 'DOCTOR', doctorProfile: { isNot: null } },
        select: {
          id: true,
          email: true,
          status: true,
          doctorProfile: {
            select: {
              firstName: true,
              lastName: true,
              fullName: true,
              specialty: true,
              phone: true,
              bio: true,
              status: true,
            },
          },
        },
      });
      if (existing === null || existing.doctorProfile === null) {
        throw new DoctorNotFoundError(doctorId);
      }

      const nextFirst =
        input.firstName !== undefined ? input.firstName.trim() : existing.doctorProfile.firstName;
      const nextLast =
        input.lastName !== undefined ? input.lastName.trim() : existing.doctorProfile.lastName;
      const nextFull = buildFullName(nextFirst, nextLast) || existing.doctorProfile.fullName;
      const nextPhone =
        input.phone !== undefined ? input.phone.trim() : existing.doctorProfile.phone;

      await tx.user.update({
        where: { id: doctorId },
        data: {
          firstName: nextFirst,
          lastName: nextLast,
          fullName: nextFull,
          ...(input.phone !== undefined ? { phone: nextPhone } : {}),
        },
      });

      const profile = await tx.doctorProfile.update({
        where: { userId: doctorId },
        data: {
          firstName: nextFirst,
          lastName: nextLast,
          fullName: nextFull,
          ...(input.specialty !== undefined ? { specialty: input.specialty.trim() } : {}),
          ...(input.phone !== undefined ? { phone: nextPhone } : {}),
          ...(input.bio !== undefined ? { bio: input.bio.trim() } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });

      return {
        id: existing.id,
        email: existing.email,
        accountStatus: existing.status,
        profile,
      };
    });

    const { assignedCounts, weeklyCounts } = await this.loadWorkloadCounts(tenantId, [doctorId]);
    return {
      id: updated.id,
      email: updated.email,
      accountStatus: updated.accountStatus,
      firstName: updated.profile.firstName,
      lastName: updated.profile.lastName,
      fullName: updated.profile.fullName,
      specialty: updated.profile.specialty,
      phone: updated.profile.phone,
      bio: updated.profile.bio,
      status: updated.profile.status,
      assignedPatientsCount: assignedCounts.get(doctorId) ?? 0,
      sessionsThisWeekCount: weeklyCounts.get(doctorId) ?? 0,
    };
  }

  async deactivate(
    auth: AuthContext,
    doctorId: string,
  ): Promise<{ readonly id: string; readonly accountStatus: 'SUSPENDED' }> {
    const tenantId = requireTenantId(auth);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findFirst({
        where: { id: doctorId, tenantId, role: 'DOCTOR', doctorProfile: { isNot: null } },
        select: { id: true },
      });
      if (existing === null) {
        throw new DoctorNotFoundError(doctorId);
      }

      const now = new Date();
      const futureActiveCount = await tx.appointment.count({
        where: {
          tenantId,
          doctorId,
          status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
          startsAt: { gte: now },
        },
      });
      if (futureActiveCount > 0) {
        throw new DoctorHasFutureAppointmentsError(doctorId);
      }

      await tx.user.update({
        where: { id: doctorId },
        data: {
          status: 'SUSPENDED',
          sessionsInvalidBefore: now,
        },
      });
      await tx.authSession.deleteMany({ where: { userId: doctorId } });

      return { id: doctorId, accountStatus: 'SUSPENDED' as const };
    });
  }

  private async loadWorkloadCounts(
    tenantId: string,
    doctorIds: readonly string[],
  ): Promise<{
    readonly assignedCounts: Map<string, number>;
    readonly weeklyCounts: Map<string, number>;
  }> {
    const assignedCounts = new Map<string, number>();
    const weeklyCounts = new Map<string, number>();
    if (doctorIds.length === 0) {
      return { assignedCounts, weeklyCounts };
    }

    const week = currentIsoWeekUtcRange();
    const [distinctPairs, weeklyGroups] = await Promise.all([
      this.prisma.appointment.findMany({
        where: {
          tenantId,
          doctorId: { in: [...doctorIds] },
          status: { not: 'CANCELLED' },
        },
        distinct: ['doctorId', 'patientId'],
        select: { doctorId: true, patientId: true },
      }),
      this.prisma.appointment.groupBy({
        by: ['doctorId'],
        where: {
          tenantId,
          doctorId: { in: [...doctorIds] },
          status: { in: ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED'] },
          startsAt: { gte: week.start, lt: week.endExclusive },
        },
        _count: { _all: true },
      }),
    ]);

    for (const pair of distinctPairs) {
      assignedCounts.set(pair.doctorId, (assignedCounts.get(pair.doctorId) ?? 0) + 1);
    }
    for (const group of weeklyGroups) {
      weeklyCounts.set(group.doctorId, group._count._all);
    }
    return { assignedCounts, weeklyCounts };
  }
}
