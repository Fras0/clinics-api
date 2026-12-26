import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuditsClinicalAccess } from '../../common/audit/clinical-audit.decorator';
import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ListMedicalHistoryQueryDto } from './dto/list-medical-history.query-dto';
import { MedicalHistoryService } from './medical-history.service';

@ApiTags('medical-records')
@ApiBearerAuth()
@Controller('patients')
export class MedicalHistoryController {
  constructor(private readonly history: MedicalHistoryService) {}

  @AuditsClinicalAccess('MEDICAL_HISTORY')
  @Get(':patientId/medical-history')
  @ApiOperation({
    summary: 'List a patient medical history',
    description: 'Requires a session credential.',
  })
  list(
    @Param('patientId', new ParseUUIDPipe({ version: '4' })) patientId: string,
    @Query() query: ListMedicalHistoryQueryDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.history.list(patientId, query, auth);
  }
}
