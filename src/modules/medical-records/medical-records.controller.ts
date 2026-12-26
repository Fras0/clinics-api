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
import { AmendMedicalRecordDto } from './dto/amend-medical-record.dto';
import { CreateAddendumDto } from './dto/create-addendum.dto';
import { CreateMedicalRecordDto } from './dto/create-medical-record.dto';
import { MedicalRecordsService } from './medical-records.service';

@ApiTags('medical-records')
@ApiBearerAuth()
@Controller('medical-records')
export class MedicalRecordsController {
  constructor(private readonly medicalRecords: MedicalRecordsService) {}

  @Roles('DOCTOR')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a medical record',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  create(@Body() dto: CreateMedicalRecordDto, @CurrentAuth() auth: AuthContext) {
    return this.medicalRecords.create(dto, auth);
  }

  @Roles('DOCTOR')
  @Patch(':recordId')
  @ApiOperation({
    summary: 'Amend a medical record',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  amend(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: AmendMedicalRecordDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.medicalRecords.amend(recordId, dto, auth);
  }

  @Roles('DOCTOR')
  @Post(':recordId/addenda')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Append a medical-record addendum',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  appendAddendum(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: CreateAddendumDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.medicalRecords.appendAddendum(recordId, dto, auth);
  }

  @AuditsClinicalAccess('MEDICAL_RECORD')
  @Get(':recordId')
  @ApiOperation({
    summary: 'Read a medical record',
    description: 'Requires a session credential.',
  })
  getById(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.medicalRecords.getById(recordId, auth);
  }

  @AuditsClinicalAccess('MEDICAL_RECORD')
  @Get(':recordId/revisions')
  @ApiOperation({
    summary: 'List medical-record revisions',
    description: 'Requires a session credential.',
  })
  listRevisions(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.medicalRecords.listRevisions(recordId, auth);
  }
}
