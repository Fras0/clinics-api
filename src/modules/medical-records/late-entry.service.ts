import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateLateEntryGrantDto } from './dto/create-late-entry-grant.dto';
import {
  LateEntryGrantExistsError,
  LateEntryNotRequiredError,
  MedicalRecordAlreadyRecordedError,
  MedicalRecordAppointmentNotFoundError,
} from './errors';
import { isWithinCreationDeadline } from './record-window';

export interface LateEntryGrantView {
  readonly id: string;
  readonly appointmentId: string;
  readonly authorizedById: string;
  readonly reason: string;
  readonly createdAt: Date;
}

@Injectable()
export class LateEntryService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
  ) {}

  async issueGrant(
    appointmentId: string,
    input: CreateLateEntryGrantDto,
    auth: AuthContext,
  ): Promise<LateEntryGrantView> {
    const tenantId = requireTenantId(auth);

    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId },
      select: { id: true, endsAt: true, medicalRecord: { select: { id: true } } },
    });
    if (!appointment) {
      throw new MedicalRecordAppointmentNotFoundError();
    }
    if (appointment.medicalRecord) {
      throw new MedicalRecordAlreadyRecordedError();
    }
    if (
      isWithinCreationDeadline(
        appointment.endsAt,
        new Date(),
        this.config.medicalRecordCreationDeadlineHours,
      )
    ) {
      throw new LateEntryNotRequiredError();
    }

    const existing = await this.prisma.medicalRecordLateEntryGrant.findUnique({
      where: { appointmentId },
      select: { id: true },
    });
    if (existing) {
      throw new LateEntryGrantExistsError();
    }

    const grant = await this.prisma.medicalRecordLateEntryGrant.create({
      data: {
        appointmentId,
        authorizedById: auth.userId,
        reason: input.reason,
      },
    });

    return {
      id: grant.id,
      appointmentId: grant.appointmentId,
      authorizedById: grant.authorizedById,
      reason: grant.reason,
      createdAt: grant.createdAt,
    };
  }

  /**
   * Marks a grant consumed in the caller's transaction. Returns the grant id when
   * a pending grant existed, otherwise undefined.
   */
  async consumeGrantIfPresent(
    tx: Prisma.TransactionClient,
    appointmentId: string,
  ): Promise<string | undefined> {
    const grant = await tx.medicalRecordLateEntryGrant.findUnique({
      where: { appointmentId },
      select: { id: true, consumedAt: true },
    });
    if (!grant || grant.consumedAt !== null) {
      return undefined;
    }

    await tx.medicalRecordLateEntryGrant.update({
      where: { id: grant.id },
      data: { consumedAt: new Date() },
    });
    return grant.id;
  }
}
