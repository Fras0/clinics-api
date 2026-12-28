import { Injectable } from '@nestjs/common';
import type { ClinicalAccessOutcome, Role } from '@prisma/client';

import { PrismaService } from '../../modules/prisma/prisma.service';
import type { ClinicalAuditResource } from './clinical-audit.decorator';
import { ClinicalAuditUnavailableError } from './errors';

export interface ClinicalAccessAuditEntry {
  readonly tenantId: string;
  readonly requesterId: string;
  readonly requesterRole: Role;
  readonly subjectPatientId: string | null;
  readonly resource: ClinicalAuditResource;
  readonly resourceId: string | null;
  readonly outcome: ClinicalAccessOutcome;
}

@Injectable()
export class ClinicalAuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Append one audit entry. Throws on failure so clinical reads fail closed. */
  async record(entry: ClinicalAccessAuditEntry): Promise<void> {
    try {
      await this.prisma.clinicalAccessAudit.create({
        data: {
          tenantId: entry.tenantId,
          requesterId: entry.requesterId,
          requesterRole: entry.requesterRole,
          subjectPatientId: entry.subjectPatientId,
          resource: entry.resource,
          resourceId: entry.resourceId,
          outcome: entry.outcome,
        },
      });
    } catch {
      throw new ClinicalAuditUnavailableError();
    }
  }
}
