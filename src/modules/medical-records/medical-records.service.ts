import { Inject, Injectable } from '@nestjs/common';
import { AppointmentStatus, Prisma, type MedicalRecord } from '@prisma/client';

import { isTreatingDoctor } from '../../common/access/treating-doctor';
import { ClinicalAuditContext } from '../../common/audit/clinical-audit-context';
import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { localCalendarDate } from '../../common/time/clinic-time';
import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { ForbiddenAccessError } from '../auth/errors';
import { ReceptionistAssignmentsService } from '../clinics/receptionist-assignments.service';
import { DoctorDayCache } from '../dashboards/doctor-day-cache';
import { PrismaService } from '../prisma/prisma.service';
import { canReadClinicalContent, type ClinicalScopeSubject } from './clinical-access';
import type { AmendMedicalRecordDto } from './dto/amend-medical-record.dto';
import type { CreateAddendumDto } from './dto/create-addendum.dto';
import type { CreateMedicalRecordDto } from './dto/create-medical-record.dto';
import type { VitalsDto } from './dto/vitals.dto';
import {
  AmendmentWindowClosedError,
  CreationDeadlinePassedError,
  MedicalRecordAlreadyRecordedError,
  MedicalRecordAppointmentNotFoundError,
  MedicalRecordNotFoundError,
  VisitNotRecordableError,
} from './errors';
import { LateEntryService } from './late-entry.service';
import {
  MedicalRecordRevisionsService,
  type MedicalRecordSnapshot,
} from './medical-record-revisions.service';
import { isWithinAmendmentWindow, isWithinCreationDeadline } from './record-window';

const RECORDABLE_STATUSES: readonly AppointmentStatus[] = ['IN_PROGRESS', 'COMPLETED'];

export interface VitalsView {
  readonly temperatureCelsius: number | null;
  readonly systolicMmHg: number | null;
  readonly diastolicMmHg: number | null;
  readonly pulseBpm: number | null;
  readonly respiratoryRatePerMin: number | null;
  readonly oxygenSaturationPct: number | null;
  readonly weightKg: number | null;
  readonly heightCm: number | null;
}

export interface AddendumView {
  readonly id: string;
  readonly body: string;
  readonly authorId: string;
  readonly createdAt: Date;
}

export interface MedicalRecordView {
  readonly id: string;
  readonly appointmentId: string;
  readonly patientId: string;
  readonly doctorId: string;
  readonly clinicId: string;
  readonly visitDate: string;
  readonly chiefComplaint: string;
  readonly diagnosis: string | null;
  readonly clinicalNotes: string | null;
  readonly vitals: VitalsView;
  readonly lateEntry: boolean;
  readonly addenda: readonly AddendumView[];
  readonly revisionCount: number;
  readonly createdAt: Date;
}

export interface MedicalRecordRevisionView {
  readonly id: string;
  readonly revisionNumber: number;
  readonly chiefComplaint: string;
  readonly diagnosis: string | null;
  readonly clinicalNotes: string | null;
  readonly vitals: VitalsView;
  readonly amendedById: string;
  readonly amendedAt: Date;
}

export interface PrescriptionSummaryView {
  readonly id: string;
  readonly issuedAt: Date;
  readonly status: string;
  readonly itemCount: number;
}

export interface MedicalHistoryEntryView {
  readonly recordId: string;
  readonly appointmentId: string;
  readonly visitDate: string;
  readonly doctor: { readonly id: string; readonly fullName: string };
  readonly clinic: { readonly id: string; readonly name: string };
  readonly chiefComplaint?: string;
  readonly diagnosis?: string | null;
  readonly clinicalNotes?: string | null;
  readonly vitals?: VitalsView;
  readonly lateEntry?: boolean;
  readonly appointmentStatus?: AppointmentStatus;
  readonly prescriptions?: readonly PrescriptionSummaryView[];
}

type RecordWithRelations = MedicalRecord & {
  appointment: { startsAt: Date; status: AppointmentStatus };
  clinic: { timezone: string };
  addenda: Array<{ id: string; body: string; authorId: string; createdAt: Date }>;
  _count: { revisions: number };
};

function vitalsInputToData(
  vitals?: VitalsDto,
): Pick<
  Prisma.MedicalRecordCreateInput,
  | 'temperatureCelsius'
  | 'systolicMmHg'
  | 'diastolicMmHg'
  | 'pulseBpm'
  | 'respiratoryRatePerMin'
  | 'oxygenSaturationPct'
  | 'weightKg'
  | 'heightCm'
> {
  if (vitals === undefined) {
    return {};
  }
  return {
    temperatureCelsius: vitals.temperatureCelsius ?? null,
    systolicMmHg: vitals.systolicMmHg ?? null,
    diastolicMmHg: vitals.diastolicMmHg ?? null,
    pulseBpm: vitals.pulseBpm ?? null,
    respiratoryRatePerMin: vitals.respiratoryRatePerMin ?? null,
    oxygenSaturationPct: vitals.oxygenSaturationPct ?? null,
    weightKg: vitals.weightKg ?? null,
    heightCm: vitals.heightCm ?? null,
  };
}

function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export function mapVitalsFromRecord(row: {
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

function snapshotFromRecord(record: MedicalRecord): MedicalRecordSnapshot {
  return {
    recordId: record.id,
    chiefComplaint: record.chiefComplaint,
    diagnosis: record.diagnosis,
    clinicalNotes: record.clinicalNotes,
    temperatureCelsius: record.temperatureCelsius?.toNumber() ?? null,
    systolicMmHg: record.systolicMmHg,
    diastolicMmHg: record.diastolicMmHg,
    pulseBpm: record.pulseBpm,
    respiratoryRatePerMin: record.respiratoryRatePerMin,
    oxygenSaturationPct: record.oxygenSaturationPct,
    weightKg: record.weightKg?.toNumber() ?? null,
    heightCm: record.heightCm?.toNumber() ?? null,
  };
}

function toMedicalRecordView(row: RecordWithRelations): MedicalRecordView {
  const timezone = row.clinic.timezone;
  return {
    id: row.id,
    appointmentId: row.appointmentId,
    patientId: row.patientId,
    doctorId: row.doctorId,
    clinicId: row.clinicId,
    visitDate: localCalendarDate(row.appointment.startsAt, timezone),
    chiefComplaint: row.chiefComplaint,
    diagnosis: row.diagnosis,
    clinicalNotes: row.clinicalNotes,
    vitals: mapVitalsFromRecord(row),
    lateEntry: row.lateEntry,
    addenda: row.addenda.map((a) => ({
      id: a.id,
      body: a.body,
      authorId: a.authorId,
      createdAt: a.createdAt,
    })),
    revisionCount: row._count.revisions,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class MedicalRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignments: ReceptionistAssignmentsService,
    private readonly revisions: MedicalRecordRevisionsService,
    private readonly lateEntry: LateEntryService,
    private readonly auditContext: ClinicalAuditContext,
    private readonly dayCache: DoctorDayCache,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  async create(input: CreateMedicalRecordDto, auth: AuthContext): Promise<MedicalRecordView> {
    const tenantId = requireTenantId(auth);

    const appointment = await this.prisma.appointment.findFirst({
      where: { id: input.appointmentId, tenantId },
      include: {
        clinic: { select: { timezone: true } },
        medicalRecord: { select: { id: true } },
      },
    });
    if (!appointment) {
      throw new MedicalRecordAppointmentNotFoundError();
    }
    if (appointment.doctorId !== auth.userId) {
      throw new ForbiddenAccessError();
    }
    if (!RECORDABLE_STATUSES.includes(appointment.status)) {
      throw new VisitNotRecordableError();
    }
    if (appointment.medicalRecord) {
      throw new MedicalRecordAlreadyRecordedError();
    }

    const now = new Date();
    const withinDeadline = isWithinCreationDeadline(
      appointment.endsAt,
      now,
      this.config.medicalRecordCreationDeadlineHours,
    );

    if (!withinDeadline) {
      const grant = await this.prisma.medicalRecordLateEntryGrant.findUnique({
        where: { appointmentId: appointment.id },
        select: { id: true, consumedAt: true },
      });
      if (!grant || grant.consumedAt !== null) {
        throw new CreationDeadlinePassedError();
      }
    }

    let created: MedicalRecordView;
    try {
      created = await this.prisma.runInTransaction(async (tx) => {
        let grantId: string | null = null;
        if (!withinDeadline) {
          grantId = (await this.lateEntry.consumeGrantIfPresent(tx, appointment.id)) ?? null;
          if (grantId === null) {
            throw new CreationDeadlinePassedError();
          }
        }

        const createdRecord = await tx.medicalRecord.create({
          data: {
            tenantId,
            appointmentId: appointment.id,
            patientId: appointment.patientId,
            doctorId: appointment.doctorId,
            clinicId: appointment.clinicId,
            chiefComplaint: input.chiefComplaint,
            diagnosis: input.diagnosis ?? null,
            clinicalNotes: input.clinicalNotes ?? null,
            lateEntry: grantId !== null,
            lateEntryGrantId: grantId,
            ...vitalsInputToData(input.vitals),
          },
          include: this.recordInclude(),
        });

        return toMedicalRecordView(createdRecord);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new MedicalRecordAlreadyRecordedError();
      }
      throw error;
    }
    await this.dayCache.bump(tenantId, appointment.doctorId);
    return created;
  }

  async amend(
    recordId: string,
    input: AmendMedicalRecordDto,
    auth: AuthContext,
  ): Promise<MedicalRecordView> {
    const tenantId = requireTenantId(auth);
    const existing = await this.loadRecord(recordId, tenantId);
    await this.assertCanReadRecord(existing, auth, tenantId);

    if (existing.doctorId !== auth.userId) {
      throw new ForbiddenAccessError();
    }
    if (
      !isWithinAmendmentWindow(
        existing.createdAt,
        new Date(),
        this.config.medicalRecordAmendmentWindowHours,
      )
    ) {
      throw new AmendmentWindowClosedError();
    }

    return this.prisma.runInTransaction(async (tx) => {
      const current = await tx.medicalRecord.findFirst({ where: { id: recordId, tenantId } });
      if (!current) {
        throw new MedicalRecordNotFoundError();
      }
      await this.revisions.recordRevision(tx, snapshotFromRecord(current), auth.userId);

      const updated = await tx.medicalRecord.update({
        where: { id: current.id },
        data: {
          ...(input.chiefComplaint !== undefined ? { chiefComplaint: input.chiefComplaint } : {}),
          ...(input.diagnosis !== undefined ? { diagnosis: input.diagnosis } : {}),
          ...(input.clinicalNotes !== undefined ? { clinicalNotes: input.clinicalNotes } : {}),
          ...(input.vitals !== undefined ? vitalsInputToData(input.vitals) : {}),
        },
        include: this.recordInclude(),
      });

      return toMedicalRecordView(updated);
    });
  }

  async appendAddendum(
    recordId: string,
    input: CreateAddendumDto,
    auth: AuthContext,
  ): Promise<MedicalRecordView> {
    const tenantId = requireTenantId(auth);
    const existing = await this.loadRecord(recordId, tenantId);
    await this.assertCanReadRecord(existing, auth, tenantId);

    if (existing.doctorId !== auth.userId) {
      throw new ForbiddenAccessError();
    }

    return this.prisma.runInTransaction(async (tx) => {
      await this.revisions.appendAddendum(tx, {
        recordId,
        authorId: auth.userId,
        body: input.body,
      });

      const updated = await tx.medicalRecord.findFirst({
        where: { id: recordId, tenantId },
        include: this.recordInclude(),
      });
      if (!updated) {
        throw new MedicalRecordNotFoundError();
      }
      return toMedicalRecordView(updated);
    });
  }

  async getById(recordId: string, auth: AuthContext): Promise<MedicalRecordView> {
    const tenantId = requireTenantId(auth);
    const record = await this.loadRecord(recordId, tenantId);
    await this.assertCanReadRecord(record, auth, tenantId);
    this.auditContext.setSubjectPatient(record.patientId);
    return toMedicalRecordView(record);
  }

  async listRevisions(
    recordId: string,
    auth: AuthContext,
  ): Promise<readonly MedicalRecordRevisionView[]> {
    const tenantId = requireTenantId(auth);
    const record = await this.loadRecord(recordId, tenantId);
    await this.assertCanReadRecord(record, auth, tenantId);
    this.auditContext.setSubjectPatient(record.patientId);

    const rows = await this.prisma.medicalRecordRevision.findMany({
      where: { recordId },
      orderBy: { revisionNumber: 'asc' },
    });

    return rows.map((row) => ({
      id: row.id,
      revisionNumber: row.revisionNumber,
      chiefComplaint: row.chiefComplaint,
      diagnosis: row.diagnosis,
      clinicalNotes: row.clinicalNotes,
      vitals: mapVitalsFromRecord(row),
      amendedById: row.amendedById,
      amendedAt: row.amendedAt,
    }));
  }

  private recordInclude() {
    return {
      appointment: { select: { startsAt: true, status: true } },
      clinic: { select: { timezone: true } },
      addenda: { orderBy: { createdAt: 'asc' as const } },
      _count: { select: { revisions: true } },
    };
  }

  private async loadRecord(recordId: string, tenantId: string): Promise<RecordWithRelations> {
    const record = await this.prisma.medicalRecord.findFirst({
      where: { id: recordId, tenantId },
      include: this.recordInclude(),
    });
    if (!record) {
      throw new MedicalRecordNotFoundError();
    }
    return record;
  }

  private async assertCanReadRecord(
    record: RecordWithRelations,
    auth: AuthContext,
    tenantId: string,
  ): Promise<void> {
    const subject = await this.buildClinicalSubject(auth, record.patientId, tenantId);
    if (
      !canReadClinicalContent(subject, {
        patientId: record.patientId,
        doctorId: record.doctorId,
        clinicId: record.clinicId,
      })
    ) {
      throw new MedicalRecordNotFoundError();
    }
  }

  private async buildClinicalSubject(
    auth: AuthContext,
    patientId: string,
    tenantId: string,
  ): Promise<ClinicalScopeSubject> {
    const assignedClinicIds = await this.assignments.assignedClinicIdsFor(auth);
    const treating =
      auth.role === 'DOCTOR'
        ? await isTreatingDoctor(this.prisma, tenantId, auth.userId, patientId)
        : false;
    return {
      userId: auth.userId,
      role: auth.role,
      assignedClinicIds,
      isTreatingDoctor: treating,
    };
  }
}
