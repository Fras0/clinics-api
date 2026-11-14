import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';

import { AuditsClinicalAccess } from '../../common/audit/clinical-audit.decorator';
import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { DiagnosticDiagramsService } from './diagnostic-diagrams.service';
import { CreateDiagnosticDiagramDto } from './dto/create-diagnostic-diagram.dto';
import { ListDiagnosticDiagramsQueryDto } from './dto/list-diagnostic-diagrams.query-dto';

@Controller('diagnostic-diagrams')
export class DiagnosticDiagramsController {
  constructor(private readonly diagrams: DiagnosticDiagramsService) {}

  @Roles('DOCTOR', 'ADMIN')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateDiagnosticDiagramDto, @CurrentAuth() auth: AuthContext) {
    return this.diagrams.create(dto, new Date(), auth);
  }
}

@Controller('patients')
export class DiagnosticDiagramListController {
  constructor(private readonly diagrams: DiagnosticDiagramsService) {}

  @Roles('PATIENT', 'DOCTOR', 'ADMIN')
  @AuditsClinicalAccess('DIAGNOSTIC_DIAGRAM')
  @Get(':patientId/diagnostic-diagrams')
  list(
    @Param('patientId', new ParseUUIDPipe({ version: '4' })) patientId: string,
    @Query() query: ListDiagnosticDiagramsQueryDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.diagrams.list(patientId, query, auth);
  }
}
