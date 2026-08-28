import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export interface MedicalRecordSnapshot {
  readonly recordId: string;
  readonly chiefComplaint: string;
  readonly diagnosis: string | null;
  readonly clinicalNotes: string | null;
  readonly temperatureCelsius: number | null;
  readonly systolicMmHg: number | null;
  readonly diastolicMmHg: number | null;
  readonly pulseBpm: number | null;
  readonly respiratoryRatePerMin: number | null;
  readonly oxygenSaturationPct: number | null;
  readonly weightKg: number | null;
  readonly heightCm: number | null;
}

/**
 * Append-only amendment history and addenda (FR-007, FR-007a).
 * Every write requires a transaction client so traces commit atomically.
 */
@Injectable()
export class MedicalRecordRevisionsService {
  async recordRevision(
    tx: Prisma.TransactionClient,
    previous: MedicalRecordSnapshot,
    amendedById: string,
  ): Promise<void> {
    const latest = await tx.medicalRecordRevision.findFirst({
      where: { recordId: previous.recordId },
      orderBy: { revisionNumber: 'desc' },
      select: { revisionNumber: true },
    });
    const revisionNumber = (latest?.revisionNumber ?? 0) + 1;

    await tx.medicalRecordRevision.create({
      data: {
        recordId: previous.recordId,
        revisionNumber,
        chiefComplaint: previous.chiefComplaint,
        diagnosis: previous.diagnosis,
        clinicalNotes: previous.clinicalNotes,
        temperatureCelsius: previous.temperatureCelsius,
        systolicMmHg: previous.systolicMmHg,
        diastolicMmHg: previous.diastolicMmHg,
        pulseBpm: previous.pulseBpm,
        respiratoryRatePerMin: previous.respiratoryRatePerMin,
        oxygenSaturationPct: previous.oxygenSaturationPct,
        weightKg: previous.weightKg,
        heightCm: previous.heightCm,
        amendedById,
      },
    });
  }

  async appendAddendum(
    tx: Prisma.TransactionClient,
    entry: { recordId: string; authorId: string; body: string },
  ): Promise<void> {
    await tx.medicalRecordAddendum.create({
      data: {
        recordId: entry.recordId,
        authorId: entry.authorId,
        body: entry.body,
      },
    });
  }
}
