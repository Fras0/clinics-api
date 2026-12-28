import { Injectable } from '@nestjs/common';
import {
  PrescriptionStatus,
  Prisma,
  type Prescription,
  type PrescriptionItem,
} from '@prisma/client';

import { isTreatingDoctor } from '../../common/access/treating-doctor';
import { ClinicalAuditContext } from '../../common/audit/clinical-audit-context';
import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ForbiddenAccessError } from '../auth/errors';
import { ReceptionistAssignmentsService } from '../clinics/receptionist-assignments.service';
import {
  canReadClinicalContent,
  canReadPrescription,
  type ClinicalRecordTarget,
  type ClinicalScopeSubject,
} from '../medical-records/clinical-access';
import { PrismaService } from '../prisma/prisma.service';
import type { CancelPrescriptionDto } from './dto/cancel-prescription.dto';
import type { IssuePrescriptionDto } from './dto/issue-prescription.dto';
import {
  PrescriptionAlreadyCancelledError,
  PrescriptionNotFoundError,
  PrescriptionRecordNotFoundError,
} from './errors';

export interface PrescriptionItemView {
  readonly position: number;
  readonly medicationName: string;
  readonly dosage: string;
  readonly frequency: string;
  readonly durationDays: number;
  readonly instructions: string | null;
}

export interface PrescriptionView {
  readonly id: string;
  readonly recordId: string;
  readonly patientId: string;
  readonly doctor: { readonly id: string; readonly fullName: string };
  readonly clinicId: string;
  readonly status: PrescriptionStatus;
  readonly closingNote: string | null;
  readonly issuedAt: Date;
  readonly items: readonly PrescriptionItemView[];
  readonly cancellationReason?: string | null;
  readonly cancelledAt?: Date | null;
}

type PrescriptionWithRelations = Prescription & {
  items: PrescriptionItem[];
  doctor: { doctorProfile: { fullName: string } | null };
};

function toItemView(item: PrescriptionItem): PrescriptionItemView {
  return {
    position: item.position,
    medicationName: item.medicationName,
    dosage: item.dosage,
    frequency: item.frequency,
    durationDays: item.durationDays,
    instructions: item.instructions,
  };
}

function toView(row: PrescriptionWithRelations): PrescriptionView {
  const base: PrescriptionView = {
    id: row.id,
    recordId: row.recordId,
    patientId: row.patientId,
    doctor: {
      id: row.doctorId,
      fullName: row.doctor.doctorProfile?.fullName ?? '',
    },
    clinicId: row.clinicId,
    status: row.status,
    closingNote: row.closingNote,
    issuedAt: row.issuedAt,
    items: row.items
      .slice()
      .sort((a, b) => a.position - b.position)
      .map(toItemView),
  };
  if (row.status === PrescriptionStatus.CANCELLED) {
    return {
      ...base,
      cancellationReason: row.cancellationReason,
      cancelledAt: row.cancelledAt,
    };
  }
  return base;
}

const PRESCRIPTION_INCLUDE = {
  items: true,
  doctor: { select: { doctorProfile: { select: { fullName: true } } } },
} as const satisfies Prisma.PrescriptionInclude;

@Injectable()
export class PrescriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: ReceptionistAssignmentsService,
    private readonly auditContext: ClinicalAuditContext,
  ) {}

  async issue(
    recordId: string,
    dto: IssuePrescriptionDto,
    auth: AuthContext,
  ): Promise<PrescriptionView> {
    const tenantId = requireTenantId(auth);

    if (auth.role !== 'DOCTOR') {
      throw new ForbiddenAccessError();
    }

    const record = await this.prisma.medicalRecord.findFirst({
      where: { id: recordId, tenantId },
      select: { id: true, patientId: true, doctorId: true, clinicId: true },
    });
    if (!record) {
      throw new PrescriptionRecordNotFoundError();
    }
    if (record.doctorId !== auth.userId) {
      throw new ForbiddenAccessError();
    }

    const created = await this.prisma.runInTransaction(async (tx) =>
      tx.prescription.create({
        data: {
          tenantId,
          recordId: record.id,
          patientId: record.patientId,
          doctorId: record.doctorId,
          clinicId: record.clinicId,
          closingNote: dto.closingNote ?? null,
          items: {
            create: dto.items.map((item, index) => ({
              position: index + 1,
              medicationName: item.medicationName,
              dosage: item.dosage,
              frequency: item.frequency,
              durationDays: item.durationDays,
              instructions: item.instructions ?? null,
            })),
          },
        },
        include: PRESCRIPTION_INCLUDE,
      }),
    );

    return toView(created);
  }

  async getById(prescriptionId: string, auth: AuthContext): Promise<PrescriptionView> {
    const tenantId = requireTenantId(auth);

    const row = await this.prisma.prescription.findFirst({
      where: { id: prescriptionId, tenantId },
      include: PRESCRIPTION_INCLUDE,
    });
    if (!row) {
      throw new PrescriptionNotFoundError();
    }

    const subject = await this.buildScopeSubject(auth, tenantId, row.patientId, row.doctorId);
    const target: ClinicalRecordTarget = {
      patientId: row.patientId,
      doctorId: row.doctorId,
      clinicId: row.clinicId,
    };
    if (!canReadPrescription(subject, target)) {
      throw new PrescriptionNotFoundError();
    }

    this.auditContext.setSubjectPatient(row.patientId);
    return toView(row);
  }

  async listForRecord(recordId: string, auth: AuthContext): Promise<readonly PrescriptionView[]> {
    const tenantId = requireTenantId(auth);

    const record = await this.prisma.medicalRecord.findFirst({
      where: { id: recordId, tenantId },
      select: { id: true, patientId: true, doctorId: true, clinicId: true },
    });
    if (!record) {
      throw new PrescriptionRecordNotFoundError();
    }

    const subject = await this.buildScopeSubject(auth, tenantId, record.patientId, record.doctorId);
    const target: ClinicalRecordTarget = {
      patientId: record.patientId,
      doctorId: record.doctorId,
      clinicId: record.clinicId,
    };
    if (!canReadClinicalContent(subject, target)) {
      throw new PrescriptionRecordNotFoundError();
    }

    this.auditContext.setSubjectPatient(record.patientId);

    const rows = await this.prisma.prescription.findMany({
      where: { recordId, tenantId },
      include: PRESCRIPTION_INCLUDE,
      orderBy: { issuedAt: 'asc' },
    });
    return rows.map(toView);
  }

  async cancel(
    prescriptionId: string,
    dto: CancelPrescriptionDto,
    auth: AuthContext,
  ): Promise<PrescriptionView> {
    const tenantId = requireTenantId(auth);

    const existing = await this.prisma.prescription.findFirst({
      where: { id: prescriptionId, tenantId },
      select: {
        id: true,
        doctorId: true,
        patientId: true,
        clinicId: true,
        status: true,
      },
    });
    if (!existing) {
      throw new PrescriptionNotFoundError();
    }

    const subject = await this.buildScopeSubject(
      auth,
      tenantId,
      existing.patientId,
      existing.doctorId,
    );
    const target: ClinicalRecordTarget = {
      patientId: existing.patientId,
      doctorId: existing.doctorId,
      clinicId: existing.clinicId,
    };
    if (!canReadPrescription(subject, target)) {
      throw new PrescriptionNotFoundError();
    }

    if (auth.role === 'DOCTOR' && auth.userId !== existing.doctorId) {
      throw new ForbiddenAccessError();
    }
    if (auth.role !== 'DOCTOR' && auth.role !== 'ADMIN') {
      throw new ForbiddenAccessError();
    }

    if (existing.status === PrescriptionStatus.CANCELLED) {
      throw new PrescriptionAlreadyCancelledError();
    }

    const updated = await this.prisma.prescription.update({
      where: { id: existing.id },
      data: {
        status: PrescriptionStatus.CANCELLED,
        cancellationReason: dto.reason,
        cancelledById: auth.userId,
        cancelledAt: new Date(),
      },
      include: PRESCRIPTION_INCLUDE,
    });

    return toView(updated);
  }

  private async buildScopeSubject(
    auth: AuthContext,
    tenantId: string,
    patientId: string,
    authoringDoctorId: string,
  ): Promise<ClinicalScopeSubject> {
    const assignedClinicIds = await this.assignments.assignedClinicIdsFor(auth);
    const treating =
      auth.role === 'DOCTOR' && auth.userId !== authoringDoctorId
        ? await isTreatingDoctor(this.prisma, tenantId, auth.userId, patientId)
        : auth.role === 'DOCTOR' && auth.userId === authoringDoctorId;

    return {
      userId: auth.userId,
      role: auth.role,
      assignedClinicIds,
      isTreatingDoctor: treating,
    };
  }
}
