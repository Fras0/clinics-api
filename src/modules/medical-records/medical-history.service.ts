import { Injectable } from '@nestjs/common';
import { AppointmentStatus, Prisma, type MedicalRecord } from '@prisma/client';

import { isTreatingDoctor } from '../../common/access/treating-doctor';
import { ClinicalAuditContext } from '../../common/audit/clinical-audit-context';
import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { buildPage, toSkipTake, type Page } from '../../common/pagination';
import { localCalendarDate } from '../../common/time/clinic-time';
import { ReceptionistAssignmentsService } from '../clinics/receptionist-assignments.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  resolveMedicalHistoryAccess,
  receptionistViewOnly,
  type ClinicalScopeSubject,
} from './clinical-access';
import type { ListMedicalHistoryQueryDto } from './dto/list-medical-history.query-dto';
import { MedicalHistoryNotFoundError } from './errors';
import type {
  MedicalHistoryEntryView,
  PrescriptionSummaryView,
  VitalsView,
} from './medical-records.service';

function mapVitalsFromRecord(row: {
  temperatureCelsius: MedicalRecord['temperatureCelsius'];
  systolicMmHg: number | null;
  diastolicMmHg: number | null;
  pulseBpm: number | null;
  respiratoryRatePerMin: number | null;
  oxygenSaturationPct: number | null;
  weightKg: MedicalRecord['weightKg'];
  heightCm: MedicalRecord['heightCm'];
}): VitalsView {
  return {
    temperatureCelsius: row.temperatureCelsius?.toNumber() ?? null,
    systolicMmHg: row.systolicMmHg,
    diastolicMmHg: row.diastolicMmHg,
    pulseBpm: row.pulseBpm,
    respiratoryRatePerMin: row.respiratoryRatePerMin,
    oxygenSaturationPct: row.oxygenSaturationPct,
    weightKg: row.weightKg?.toNumber() ?? null,
    heightCm: row.heightCm?.toNumber() ?? null,
  };
}

type HistoryRow = {
  id: string;
  appointmentId: string;
  doctorId: string;
  clinicId: string;
  chiefComplaint: string;
  diagnosis: string | null;
  clinicalNotes: string | null;
  lateEntry: boolean;
  temperatureCelsius: MedicalRecord['temperatureCelsius'];
  systolicMmHg: number | null;
  diastolicMmHg: number | null;
  pulseBpm: number | null;
  respiratoryRatePerMin: number | null;
  oxygenSaturationPct: number | null;
  weightKg: MedicalRecord['weightKg'];
  heightCm: MedicalRecord['heightCm'];
  appointment: { startsAt: Date; status: AppointmentStatus };
  clinic: { timezone: string; name: string };
  doctor: { doctorProfile: { fullName: string } | null };
  prescriptions: Array<{
    id: string;
    issuedAt: Date;
    status: string;
    _count: { items: number };
  }>;
};

@Injectable()
export class MedicalHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: ReceptionistAssignmentsService,
    private readonly auditContext: ClinicalAuditContext,
  ) {}

  async list(
    patientId: string,
    query: ListMedicalHistoryQueryDto,
    auth: AuthContext,
  ): Promise<Page<MedicalHistoryEntryView>> {
    const tenantId = requireTenantId(auth);

    const assignedClinicIds = await this.assignments.assignedClinicIdsFor(auth);
    const treating =
      auth.role === 'DOCTOR'
        ? await isTreatingDoctor(this.prisma, tenantId, auth.userId, patientId)
        : false;

    const hasRecordsAtAssignedClinic =
      auth.role === 'RECEPTIONIST'
        ? await this.hasRecordsAtClinics(tenantId, patientId, assignedClinicIds)
        : false;

    const subject: ClinicalScopeSubject = {
      userId: auth.userId,
      role: auth.role,
      assignedClinicIds,
      isTreatingDoctor: treating,
    };

    const access = resolveMedicalHistoryAccess(subject, patientId, hasRecordsAtAssignedClinic);
    if (access === 'denied') {
      throw new MedicalHistoryNotFoundError();
    }

    if (auth.role === 'ADMIN') {
      const patient = await this.prisma.user.findFirst({
        where: { id: patientId, tenantId },
        select: { id: true },
      });
      if (!patient) {
        throw new MedicalHistoryNotFoundError();
      }
    }

    this.auditContext.setSubjectPatient(patientId);

    const where: Prisma.MedicalRecordWhereInput = { tenantId, patientId };
    if (receptionistViewOnly(subject)) {
      where.clinicId = { in: [...assignedClinicIds] };
    }

    const { skip, take } = toSkipTake(query.page, query.pageSize);

    const [rows, total] = await Promise.all([
      this.prisma.medicalRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          appointment: { select: { startsAt: true, status: true } },
          clinic: { select: { timezone: true, name: true } },
          doctor: { select: { doctorProfile: { select: { fullName: true } } } },
          prescriptions: {
            where: { tenantId },
            select: {
              id: true,
              issuedAt: true,
              status: true,
              _count: { select: { items: true } },
            },
          },
        },
      }),
      this.prisma.medicalRecord.count({ where }),
    ]);

    const items = rows.map((row) => this.toHistoryEntry(row, access === 'non-clinical'));
    return buildPage(items, query.page, query.pageSize, total);
  }

  private toHistoryEntry(row: HistoryRow, nonClinical: boolean): MedicalHistoryEntryView {
    const visitDate = localCalendarDate(row.appointment.startsAt, row.clinic.timezone);
    const doctorName = row.doctor.doctorProfile?.fullName ?? '';

    if (nonClinical) {
      return {
        recordId: row.id,
        appointmentId: row.appointmentId,
        visitDate,
        doctor: { id: row.doctorId, fullName: doctorName },
        clinic: { id: row.clinicId, name: row.clinic.name },
        appointmentStatus: row.appointment.status,
      };
    }

    const prescriptions: readonly PrescriptionSummaryView[] = row.prescriptions.map((p) => ({
      id: p.id,
      issuedAt: p.issuedAt,
      status: p.status,
      itemCount: p._count.items,
    }));

    return {
      recordId: row.id,
      appointmentId: row.appointmentId,
      visitDate,
      doctor: { id: row.doctorId, fullName: doctorName },
      clinic: { id: row.clinicId, name: row.clinic.name },
      chiefComplaint: row.chiefComplaint,
      diagnosis: row.diagnosis,
      clinicalNotes: row.clinicalNotes,
      vitals: mapVitalsFromRecord(row),
      lateEntry: row.lateEntry,
      prescriptions,
    };
  }

  private async hasRecordsAtClinics(
    tenantId: string,
    patientId: string,
    clinicIds: readonly string[],
  ): Promise<boolean> {
    if (clinicIds.length === 0) {
      return false;
    }
    const record = await this.prisma.medicalRecord.findFirst({
      where: { tenantId, patientId, clinicId: { in: [...clinicIds] } },
      select: { id: true },
    });
    return record !== null;
  }
}
