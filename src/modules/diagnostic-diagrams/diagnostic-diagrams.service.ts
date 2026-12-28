import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type ChartItem,
  type DiagnosticDiagram,
  type LineChartPoint,
} from '@prisma/client';

import { isTreatingDoctor } from '../../common/access/treating-doctor';
import { ClinicalAuditContext } from '../../common/audit/clinical-audit-context';
import { requireTenantId } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { buildPage, toSkipTake, type Page } from '../../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { listScope } from '../radiology/radiology-access';
import { assertDiagram, DiagramRulesError, normalizeUnit } from './diagram-rules';
import type { CreateDiagnosticDiagramDto } from './dto/create-diagnostic-diagram.dto';
import type { ListDiagnosticDiagramsQueryDto } from './dto/list-diagnostic-diagrams.query-dto';
import {
  DiagramBandNotAllowedError,
  DiagramInvalidDatasetError,
  DiagramNotFoundError,
} from './errors';

interface ReferenceBandView {
  readonly lower: number;
  readonly upper: number;
}

interface LinePointView {
  readonly measuredAt: string;
  readonly value: number;
}

interface ChartItemView {
  readonly label: string;
  readonly value: number;
  readonly referenceBand?: ReferenceBandView;
}

export interface DiagnosticDiagramView {
  readonly id: string;
  readonly patientId: string;
  readonly authorId: string;
  readonly testName: string;
  readonly category: DiagnosticDiagram['category'];
  readonly unit?: string;
  readonly recordedAt: string;
  readonly referenceBand?: ReferenceBandView;
  readonly points?: readonly LinePointView[];
  readonly items?: readonly ChartItemView[];
}

const DIAGRAM_INCLUDE = {
  points: { orderBy: { measuredAt: 'asc' as const } },
  items: { orderBy: { sortOrder: 'asc' as const } },
} satisfies Prisma.DiagnosticDiagramInclude;

type DiagramWithChildren = DiagnosticDiagram & {
  points: LineChartPoint[];
  items: ChartItem[];
};

@Injectable()
export class DiagnosticDiagramsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditContext: ClinicalAuditContext,
  ) {}

  async create(
    input: CreateDiagnosticDiagramDto,
    now: Date,
    auth: AuthContext,
  ): Promise<DiagnosticDiagramView> {
    const tenantId = requireTenantId(auth);
    this.assertRules(input, now);
    const patient = await this.prisma.user.findFirst({
      where: { id: input.patientId, tenantId },
      select: { role: true },
    });
    if (patient === null || patient.role !== 'PATIENT') {
      throw new DiagramNotFoundError();
    }
    if (
      auth.role === 'DOCTOR' &&
      !(await isTreatingDoctor(this.prisma, tenantId, auth.userId, input.patientId))
    ) {
      throw new DiagramNotFoundError();
    }
    const unit = normalizeUnit(input.unit);
    const recordedAt = new Date(input.recordedAt);
    const created = await this.prisma.runInTransaction(async (tx) => {
      const diagram = await tx.diagnosticDiagram.create({
        data: {
          tenantId,
          patientId: input.patientId,
          authorId: auth.userId,
          testName: input.testName,
          category: input.category,
          unit,
          recordedAt,
          referenceLower: input.category === 'LINE_CHART' ? (input.referenceBand?.lower ?? null) : null,
          referenceUpper: input.category === 'LINE_CHART' ? (input.referenceBand?.upper ?? null) : null,
        },
      });
      if (input.category === 'LINE_CHART') {
        await tx.lineChartPoint.createMany({
          data: (input.points ?? []).map((point) => ({
            diagramId: diagram.id,
            measuredAt: new Date(point.measuredAt),
            value: point.value,
          })),
        });
      } else {
        await tx.chartItem.createMany({
          data: (input.items ?? []).map((item, index) => ({
            diagramId: diagram.id,
            label: item.label,
            value: item.value,
            referenceLower: item.referenceBand?.lower ?? null,
            referenceUpper: item.referenceBand?.upper ?? null,
            sortOrder: index,
          })),
        });
      }
      return tx.diagnosticDiagram.findUniqueOrThrow({
        where: { id: diagram.id },
        include: DIAGRAM_INCLUDE,
      });
    });
    return toView(created);
  }

  async list(
    patientId: string,
    query: ListDiagnosticDiagramsQueryDto,
    auth: AuthContext,
  ): Promise<Page<DiagnosticDiagramView>> {
    const tenantId = requireTenantId(auth);
    this.auditContext.setSubjectPatient(patientId);
    const patient = await this.prisma.user.findFirst({
      where: { id: patientId, tenantId },
      select: { role: true },
    });
    if (patient === null || patient.role !== 'PATIENT') {
      throw new DiagramNotFoundError();
    }
    if (auth.role === 'PATIENT' && auth.userId !== patientId) {
      throw new DiagramNotFoundError();
    }
    const treating =
      auth.role === 'DOCTOR'
        ? await isTreatingDoctor(this.prisma, tenantId, auth.userId, patientId)
        : false;
    const scope = listScope({ role: auth.role, userId: auth.userId, isTreatingDoctor: treating });
    if (scope === 'none') {
      throw new DiagramNotFoundError();
    }
    if (scope === 'authored-only') {
      const authored = await this.prisma.diagnosticDiagram.count({
        where: { tenantId, patientId, authorId: auth.userId },
      });
      if (authored === 0) {
        throw new DiagramNotFoundError();
      }
    }
    const where: Prisma.DiagnosticDiagramWhereInput = {
      tenantId,
      patientId,
      ...(scope === 'authored-only' ? { authorId: auth.userId } : {}),
      ...(query.category !== undefined ? { category: query.category } : {}),
    };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      this.prisma.diagnosticDiagram.findMany({
        where,
        orderBy: { recordedAt: 'desc' },
        skip,
        take,
        include: DIAGRAM_INCLUDE,
      }),
      this.prisma.diagnosticDiagram.count({ where }),
    ]);
    return buildPage(rows.map((row) => toView(row)), query.page, query.pageSize, total);
  }

  private assertRules(input: CreateDiagnosticDiagramDto, now: Date): void {
    try {
      assertDiagram(input, now);
    } catch (error) {
      if (error instanceof DiagramRulesError && error.code === 'band_not_allowed') {
        throw new DiagramBandNotAllowedError();
      }
      throw new DiagramInvalidDatasetError();
    }
  }

}

function toView(row: DiagramWithChildren): DiagnosticDiagramView {
  const view: DiagnosticDiagramView = {
    id: row.id,
    patientId: row.patientId,
    authorId: row.authorId,
    testName: row.testName,
    category: row.category,
    recordedAt: row.recordedAt.toISOString(),
  };
  const withUnit = row.unit === null ? view : { ...view, unit: row.unit };
  const withBand =
    row.referenceLower === null || row.referenceUpper === null
      ? withUnit
      : {
          ...withUnit,
          referenceBand: {
            lower: row.referenceLower.toNumber(),
            upper: row.referenceUpper.toNumber(),
          },
        };
  if (row.category === 'LINE_CHART') {
    return {
      ...withBand,
      points: row.points.map((point) => ({
        measuredAt: point.measuredAt.toISOString(),
        value: point.value.toNumber(),
      })),
    };
  }
  return {
    ...withBand,
    items: row.items.map((item) => {
      const entry: ChartItemView = {
        label: item.label,
        value: item.value.toNumber(),
      };
      if (item.referenceLower === null || item.referenceUpper === null) {
        return entry;
      }
      return {
        ...entry,
        referenceBand: {
          lower: item.referenceLower.toNumber(),
          upper: item.referenceUpper.toNumber(),
        },
      };
    }),
  };
}
