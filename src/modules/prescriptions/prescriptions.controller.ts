import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuditsClinicalAccess } from '../../common/audit/clinical-audit.decorator';
import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CancelPrescriptionDto } from './dto/cancel-prescription.dto';
import { IssuePrescriptionDto } from './dto/issue-prescription.dto';
import { PrescriptionsService } from './prescriptions.service';

@ApiTags('prescriptions')
@ApiBearerAuth()
@Controller()
export class PrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Roles('DOCTOR')
  @Post('medical-records/:recordId/prescriptions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Issue a prescription',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  issue(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: IssuePrescriptionDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.prescriptions.issue(recordId, dto, auth);
  }

  @AuditsClinicalAccess('PRESCRIPTION')
  @Get('prescriptions/:prescriptionId')
  @ApiOperation({
    summary: 'Read a prescription',
    description: 'Requires a session credential.',
  })
  getById(
    @Param('prescriptionId', new ParseUUIDPipe({ version: '4' })) prescriptionId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.prescriptions.getById(prescriptionId, auth);
  }

  @AuditsClinicalAccess('PRESCRIPTION')
  @Get('medical-records/:recordId/prescriptions')
  @ApiOperation({
    summary: 'List prescriptions for a medical record',
    description: 'Requires a session credential.',
  })
  listForRecord(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.prescriptions.listForRecord(recordId, auth);
  }

  @Roles('DOCTOR', 'ADMIN')
  @Patch('prescriptions/:prescriptionId/cancel')
  @ApiOperation({
    summary: 'Cancel a prescription',
    description: 'Requires a session credential. Roles: DOCTOR, ADMIN.',
  })
  cancel(
    @Param('prescriptionId', new ParseUUIDPipe({ version: '4' })) prescriptionId: string,
    @Body() dto: CancelPrescriptionDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.prescriptions.cancel(prescriptionId, dto, auth);
  }
}
