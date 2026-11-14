import { Module } from '@nestjs/common';

import { ClinicalAuditModule } from '../../common/audit/clinical-audit.module';
import {
  DiagnosticDiagramListController,
  DiagnosticDiagramsController,
} from './diagnostic-diagrams.controller';
import { DiagnosticDiagramsService } from './diagnostic-diagrams.service';

@Module({
  imports: [ClinicalAuditModule],
  controllers: [DiagnosticDiagramsController, DiagnosticDiagramListController],
  providers: [DiagnosticDiagramsService],
})
export class DiagnosticDiagramsModule {}
