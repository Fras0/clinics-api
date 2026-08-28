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

import { AuditsClinicalAccess } from '../../common/audit/clinical-audit.decorator';
import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { AmendMedicalRecordDto } from './dto/amend-medical-record.dto';
import { CreateAddendumDto } from './dto/create-addendum.dto';
import { CreateMedicalRecordDto } from './dto/create-medical-record.dto';
import { MedicalRecordsService } from './medical-records.service';

@Controller('medical-records')
export class MedicalRecordsController {
  constructor(private readonly medicalRecords: MedicalRecordsService) {}

  @Roles('DOCTOR')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateMedicalRecordDto, @CurrentAuth() auth: AuthContext) {
    return this.medicalRecords.create(dto, auth);
  }

  @Roles('DOCTOR')
  @Patch(':recordId')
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
  appendAddendum(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: CreateAddendumDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.medicalRecords.appendAddendum(recordId, dto, auth);
  }

  @AuditsClinicalAccess('MEDICAL_RECORD')
  @Get(':recordId')
  getById(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.medicalRecords.getById(recordId, auth);
  }

  @AuditsClinicalAccess('MEDICAL_RECORD')
  @Get(':recordId/revisions')
  listRevisions(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.medicalRecords.listRevisions(recordId, auth);
  }
}
