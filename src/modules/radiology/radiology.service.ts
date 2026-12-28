import { Injectable } from '@nestjs/common';
import { Prisma, type RadiologyRecord } from '@prisma/client';

import { isTreatingDoctor } from '../../common/access/treating-doctor';
import { ClinicalAuditContext } from '../../common/audit/clinical-audit-context';
import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { buildPage, toSkipTake, type Page } from '../../common/pagination';
import { ForbiddenAccessError } from '../auth/errors';
import { PrismaService } from '../prisma/prisma.service';
import { cleanDisplayName } from '../storage/display-name';
import { StorageDisplayNameInvalidError, StorageObjectNotFoundError, StorageUploadMismatchError } from '../storage/errors';
import { StorageService, type DownloadUrlView } from '../storage/storage.service';
import { matchesDeclaredType } from '../storage/magic-bytes';
import { mimeForExtension, parseStorageKey } from '../storage/storage-key';
import type { CreateRadiologyRecordDto } from './dto/create-radiology-record.dto';
import type { ListRadiologyRecordsQueryDto } from './dto/list-radiology-records.query-dto';
import { RadiologyAlreadyAttachedError, RadiologyNotFoundError, RadiologyWrongFileError } from './errors';
import { canMutate, listScope } from './radiology-access';

export interface RadiologyRecordView {
  readonly id: string;
  readonly patientId: string;
  readonly authorId: string;
  readonly scanType: RadiologyRecord['scanType'];
  readonly bodyPart: string;
  readonly displayName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly status: RadiologyRecord['status'];
  readonly impression: string | null;
  readonly recordedAt: string;
  readonly download?: DownloadUrlView;
}

@Injectable()
export class RadiologyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly auditContext: ClinicalAuditContext,
  ) {}

  async attach(input: CreateRadiologyRecordDto, auth: AuthContext): Promise<RadiologyRecordView> {
    const tenantId = requireTenantId(auth);
    const parsed = parseStorageKey(input.storageKey);
    if (!parsed.ok) {
      throw new RadiologyWrongFileError();
    }
    if (parsed.tenantId !== tenantId.toLowerCase()) {
      throw new RadiologyNotFoundError();
    }
    if (parsed.category !== 'radiology' || parsed.patientId !== input.patientId) {
      throw new RadiologyWrongFileError();
    }
    const patient = await this.prisma.user.findFirst({
      where: { id: input.patientId, tenantId },
      select: { role: true },
    });
    if (patient === null || patient.role !== 'PATIENT') {
      throw new RadiologyNotFoundError();
    }
    if (
      auth.role === 'DOCTOR' &&
      !(await isTreatingDoctor(this.prisma, tenantId, auth.userId, input.patientId))
    ) {
      throw new RadiologyNotFoundError();
    }
    const cleaned = cleanDisplayName(input.displayName);
    if (!cleaned.ok) {
      throw new StorageDisplayNameInvalidError();
    }
    const head = await this.storage.readObjectHead(input.storageKey);
    if (head === undefined) {
      throw new StorageObjectNotFoundError();
    }
    const expectedMime = mimeForExtension(parsed.ext);
    if (head.mimeType !== input.mimeType || head.mimeType !== expectedMime || head.sizeBytes !== input.sizeBytes) {
      throw new StorageUploadMismatchError();
    }
    const prefix = await this.storage.readObjectPrefix(input.storageKey, 16);
    if (prefix === undefined || !matchesDeclaredType(prefix, input.mimeType)) {
      throw new StorageUploadMismatchError();
    }

    try {
      const created = await this.prisma.runInTransaction((tx) =>
        tx.radiologyRecord.create({
          data: {
            tenantId,
            patientId: input.patientId,
            authorId: auth.userId,
            scanType: input.scanType,
            bodyPart: input.bodyPart,
            displayName: cleaned.value,
            mimeType: head.mimeType,
            fileSizeBytes: head.sizeBytes,
            storageKey: input.storageKey,
            status: 'AVAILABLE',
            impression: blankToNull(input.impression),
          },
        }),
      );
      return toView(created);
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new RadiologyAlreadyAttachedError();
      }
      throw error;
    }
  }

  async replaceImpression(
    recordId: string,
    impression: string,
    auth: AuthContext,
  ): Promise<RadiologyRecordView> {
    const tenantId = requireTenantId(auth);
    const record = await this.loadVisibleRecord(recordId, tenantId, auth);
    const next = blankToNull(impression);
    const updated = await this.prisma.runInTransaction(async (tx) => {
      await tx.radiologyImpressionRevision.create({
        data: {
          recordId: record.id,
          impression: record.impression,
          authorId: auth.userId,
        },
      });
      return tx.radiologyRecord.update({
        where: { id: record.id },
        data: { impression: next },
      });
    });
    return toView(updated);
  }

  async setStatus(
    recordId: string,
    status: RadiologyRecord['status'],
    auth: AuthContext,
  ): Promise<RadiologyRecordView> {
    const tenantId = requireTenantId(auth);
    const record = await this.loadVisibleRecord(recordId, tenantId, auth);
    if (record.status === status) {
      return toView(record);
    }
    const updated = await this.prisma.radiologyRecord.update({
      where: { id: record.id },
      data: { status },
    });
    return toView(updated);
  }

  async list(
    patientId: string,
    query: ListRadiologyRecordsQueryDto,
    auth: AuthContext,
  ): Promise<Page<RadiologyRecordView>> {
    const tenantId = requireTenantId(auth);
    this.auditContext.setSubjectPatient(patientId);
    await this.assertReadablePatient(patientId, tenantId, auth);
    const scope = await this.scopeFor(patientId, tenantId, auth);
    if (scope === 'none') {
      throw new RadiologyNotFoundError();
    }
    const where: Prisma.RadiologyRecordWhereInput =
      scope === 'authored-only'
        ? { tenantId, patientId, authorId: auth.userId }
        : { tenantId, patientId };
    if (scope === 'authored-only') {
      const authored = await this.prisma.radiologyRecord.count({ where });
      if (authored === 0) {
        throw new RadiologyNotFoundError();
      }
    }
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      this.prisma.radiologyRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.radiologyRecord.count({ where }),
    ]);
    const items: RadiologyRecordView[] = [];
    for (const row of rows) {
      const download = await this.storage.createDownloadUrl(row, tenantId);
      items.push(toView(row, download));
    }
    return buildPage(items, query.page, query.pageSize, total);
  }

  private async loadVisibleRecord(
    recordId: string,
    tenantId: string,
    auth: AuthContext,
  ): Promise<RadiologyRecord> {
    const record = await this.prisma.radiologyRecord.findFirst({
      where: { id: recordId, tenantId },
    });
    if (record === null) {
      throw new RadiologyNotFoundError();
    }
    const scope = await this.scopeFor(record.patientId, tenantId, auth);
    const visible = scope === 'all' || (scope === 'authored-only' && record.authorId === auth.userId);
    if (!visible) {
      throw new RadiologyNotFoundError();
    }
    const treating =
      auth.role === 'DOCTOR'
        ? await isTreatingDoctor(this.prisma, tenantId, auth.userId, record.patientId)
        : false;
    if (!canMutate({ role: auth.role, userId: auth.userId, isTreatingDoctor: treating }, record)) {
      throw new ForbiddenAccessError();
    }
    return record;
  }

  private async assertReadablePatient(
    patientId: string,
    tenantId: string,
    auth: AuthContext,
  ): Promise<void> {
    const patient = await this.prisma.user.findFirst({
      where: { id: patientId, tenantId },
      select: { role: true },
    });
    if (patient === null || patient.role !== 'PATIENT') {
      throw new RadiologyNotFoundError();
    }
    if (auth.role === 'PATIENT' && auth.userId !== patientId) {
      throw new RadiologyNotFoundError();
    }
  }

  private async scopeFor(patientId: string, tenantId: string, auth: AuthContext) {
    const treating =
      auth.role === 'DOCTOR'
        ? await isTreatingDoctor(this.prisma, tenantId, auth.userId, patientId)
        : false;
    return listScope({ role: auth.role, userId: auth.userId, isTreatingDoctor: treating });
  }
}

function toView(row: RadiologyRecord, download?: DownloadUrlView): RadiologyRecordView {
  const view: RadiologyRecordView = {
    id: row.id,
    patientId: row.patientId,
    authorId: row.authorId,
    scanType: row.scanType,
    bodyPart: row.bodyPart,
    displayName: row.displayName,
    mimeType: row.mimeType,
    sizeBytes: row.fileSizeBytes,
    status: row.status,
    impression: row.impression,
    recordedAt: row.createdAt.toISOString(),
  };
  if (download === undefined) {
    return view;
  }
  return { ...view, download };
}

function blankToNull(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
