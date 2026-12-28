import { Inject, Injectable } from '@nestjs/common';
import { AppointmentStatus } from '@prisma/client';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { isTreatingDoctor } from '../../common/access/treating-doctor';
import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { cleanDisplayName } from './display-name';
import type { ConfirmFileDto } from './dto/confirm-file.dto';
import type { CreateUploadPermissionDto } from './dto/create-upload-permission.dto';
import {
  StorageDisplayNameInvalidError,
  StorageFileTooLargeError,
  StorageInvalidKeyError,
  StorageObjectNotFoundError,
  StorageUploadMismatchError,
} from './errors';
import { matchesDeclaredType } from './magic-bytes';
import { OBJECT_STORAGE, type ObjectStorage } from './object-storage';
import { buildStorageKey, mimeForExtension, parseStorageKey } from './storage-key';

export interface UploadPermissionView {
  readonly storageKey: string;
  readonly method: 'PUT';
  readonly uploadUrl: string;
  readonly headers: {
    readonly 'Content-Type': string;
    readonly 'Content-Length': string;
  };
  readonly displayName: string;
  readonly expiresAt: string;
}

export interface ConfirmedFileView {
  readonly storageKey: string;
  readonly category: 'RADIOLOGY' | 'LAB_TEST';
  readonly patientId: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface DownloadUrlView {
  readonly url: string;
  readonly expiresAt: string;
}

export interface DownloadSource {
  readonly storageKey: string;
  readonly mimeType: string;
  readonly displayName: string;
}

/**
 * Direct-to-bucket permissions. Nothing here writes PostgreSQL or an audit row,
 * and no method accepts file bytes.
 */
@Injectable()
export class StorageService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
    @Inject(OBJECT_STORAGE) private readonly objects: ObjectStorage,
  ) {}

  async createUploadPermission(
    input: CreateUploadPermissionDto,
    auth: AuthContext,
  ): Promise<UploadPermissionView> {
    const tenantId = requireTenantId(auth);
    await this.assertPatientInScope(input.patientId, tenantId, auth);
    if (input.sizeBytes > this.config.storage.maxFileSizeBytes) {
      throw new StorageFileTooLargeError();
    }
    const cleaned = cleanDisplayName(input.displayName);
    if (!cleaned.ok) {
      throw new StorageDisplayNameInvalidError();
    }
    const storageKey = buildStorageKey({
      tenantId,
      category: input.category === 'RADIOLOGY' ? 'radiology' : 'lab_test',
      patientId: input.patientId,
      mimeType: input.mimeType,
    });
    const presigned = await this.objects.presignPut({
      key: storageKey,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresInSeconds: this.config.storage.presignExpirySeconds,
    });
    return {
      storageKey,
      method: 'PUT',
      uploadUrl: presigned.url,
      headers: presigned.headers,
      displayName: cleaned.value,
      expiresAt: presigned.expiresAt.toISOString(),
    };
  }

  async confirm(input: ConfirmFileDto, auth: AuthContext): Promise<ConfirmedFileView> {
    const tenantId = requireTenantId(auth);
    const parsed = parseStorageKey(input.storageKey);
    if (!parsed.ok) {
      throw new StorageInvalidKeyError();
    }
    if (parsed.tenantId !== tenantId.toLowerCase()) {
      throw new StorageObjectNotFoundError();
    }
    await this.assertPatientInScope(parsed.patientId, tenantId, auth);
    const head = await this.objects.head(input.storageKey);
    if (head === undefined) {
      throw new StorageObjectNotFoundError();
    }
    const expectedMime = mimeForExtension(parsed.ext);
    if (
      head.mimeType !== expectedMime ||
      head.sizeBytes <= 0 ||
      head.sizeBytes > this.config.storage.maxFileSizeBytes
    ) {
      throw new StorageUploadMismatchError();
    }
    const prefix = await this.objects.readPrefix(input.storageKey, 16);
    if (prefix === undefined || !matchesDeclaredType(prefix, expectedMime)) {
      throw new StorageUploadMismatchError();
    }
    return {
      storageKey: input.storageKey,
      category: parsed.category === 'radiology' ? 'RADIOLOGY' : 'LAB_TEST',
      patientId: parsed.patientId,
      mimeType: head.mimeType,
      sizeBytes: head.sizeBytes,
    };
  }

  /** Presign a GET for a record the caller has already been allowed to read. */
  async createDownloadUrl(record: DownloadSource, tenantId: string): Promise<DownloadUrlView> {
    const parsed = parseStorageKey(record.storageKey);
    if (!parsed.ok || parsed.tenantId !== tenantId.toLowerCase()) {
      throw new StorageObjectNotFoundError();
    }
    const cleaned = cleanDisplayName(record.displayName);
    const presigned = await this.objects.presignGet({
      key: record.storageKey,
      mimeType: record.mimeType,
      downloadFileName: cleaned.ok ? cleaned.value : record.displayName,
      expiresInSeconds: this.config.storage.presignExpirySeconds,
    });
    return { url: presigned.url, expiresAt: presigned.expiresAt.toISOString() };
  }

  /** Head used by radiology attach after the key prefix has been checked. */
  async readObjectHead(key: string): Promise<{ mimeType: string; sizeBytes: number } | undefined> {
    return this.objects.head(key);
  }

  /** Leading bytes used by confirm and radiology attach. Missing object returns undefined. */
  async readObjectPrefix(key: string, byteCount: number): Promise<Uint8Array | undefined> {
    return this.objects.readPrefix(key, byteCount);
  }

  private async assertPatientInScope(
    patientId: string,
    tenantId: string,
    auth: AuthContext,
  ): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id: patientId, tenantId },
      select: { role: true },
    });
    if (user === null || user.role !== 'PATIENT') {
      throw new StorageObjectNotFoundError();
    }
    if (auth.role === 'ADMIN') {
      return;
    }
    if (auth.role === 'DOCTOR') {
      if (!(await isTreatingDoctor(this.prisma, tenantId, auth.userId, patientId))) {
        throw new StorageObjectNotFoundError();
      }
      return;
    }
    if (auth.role === 'RECEPTIONIST') {
      await this.assertReceptionistAppointment(patientId, tenantId, auth.userId);
      return;
    }
    throw new StorageObjectNotFoundError();
  }

  /** Same non-cancelled appointment rule as prescriptions, duplicated on purpose. */
  private async assertReceptionistAppointment(
    patientId: string,
    tenantId: string,
    receptionistId: string,
  ): Promise<void> {
    const assignments = await this.prisma.receptionistClinicAssignment.findMany({
      where: { tenantId, userId: receptionistId },
      select: { clinicId: true },
    });
    const clinicIds = assignments.map((assignment) => assignment.clinicId);
    if (clinicIds.length === 0) {
      throw new StorageObjectNotFoundError();
    }
    const appointment = await this.prisma.appointment.findFirst({
      where: {
        tenantId,
        patientId,
        clinicId: { in: clinicIds },
        status: { not: AppointmentStatus.CANCELLED },
      },
      select: { id: true },
    });
    if (appointment === null) {
      throw new StorageObjectNotFoundError();
    }
  }
}
