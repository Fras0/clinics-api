import { Injectable } from '@nestjs/common';
import type { ClinicalAccessAudit, Prisma } from '@prisma/client';

import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { buildPage, toSkipTake, type Page } from '../../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import type { ListClinicalAccessAuditsQueryDto } from './dto/list-clinical-access-audits.query-dto';

export interface ClinicalAccessAuditView {
  readonly id: string;
  readonly requesterId: string;
  readonly requesterRole: ClinicalAccessAudit['requesterRole'];
  readonly subjectPatientId: string | null;
  readonly resource: string;
  readonly resourceId: string | null;
  readonly outcome: ClinicalAccessAudit['outcome'];
  readonly occurredAt: string;
}

@Injectable()
export class ClinicalAuditQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    auth: AuthContext,
    query: ListClinicalAccessAuditsQueryDto,
  ): Promise<Page<ClinicalAccessAuditView>> {
    const tenantId = requireTenantId(auth);
    const where: Prisma.ClinicalAccessAuditWhereInput = {
      tenantId,
      ...(query.patientId !== undefined ? { subjectPatientId: query.patientId } : {}),
      ...(query.requesterId !== undefined ? { requesterId: query.requesterId } : {}),
      ...(query.resource !== undefined ? { resource: query.resource } : {}),
      ...(query.outcome !== undefined ? { outcome: query.outcome } : {}),
      ...(query.from !== undefined || query.to !== undefined
        ? {
            occurredAt: {
              ...(query.from !== undefined ? { gte: new Date(query.from) } : {}),
              ...(query.to !== undefined ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      this.prisma.clinicalAccessAudit.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.clinicalAccessAudit.count({ where }),
    ]);
    return buildPage(rows.map(toView), query.page, query.pageSize, total);
  }
}

function toView(row: ClinicalAccessAudit): ClinicalAccessAuditView {
  return {
    id: row.id,
    requesterId: row.requesterId,
    requesterRole: row.requesterRole,
    subjectPatientId: row.subjectPatientId,
    resource: row.resource,
    resourceId: row.resourceId,
    outcome: row.outcome,
    occurredAt: row.occurredAt.toISOString(),
  };
}
