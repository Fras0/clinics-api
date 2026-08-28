import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';

import { AuditsClinicalAccess } from '../../common/audit/clinical-audit.decorator';
import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ListMedicalHistoryQueryDto } from './dto/list-medical-history.query-dto';
import { MedicalHistoryService } from './medical-history.service';

@Controller('patients')
export class MedicalHistoryController {
  constructor(private readonly history: MedicalHistoryService) {}

  @AuditsClinicalAccess('MEDICAL_HISTORY')
  @Get(':patientId/medical-history')
  list(
    @Param('patientId', new ParseUUIDPipe({ version: '4' })) patientId: string,
    @Query() query: ListMedicalHistoryQueryDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.history.list(patientId, query, auth);
  }
}
