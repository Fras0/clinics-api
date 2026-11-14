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
  Query,
} from '@nestjs/common';

import { AuditsClinicalAccess } from '../../common/audit/clinical-audit.decorator';
import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CreateRadiologyRecordDto } from './dto/create-radiology-record.dto';
import { ListRadiologyRecordsQueryDto } from './dto/list-radiology-records.query-dto';
import { ReplaceImpressionDto } from './dto/replace-impression.dto';
import { SetRadiologyStatusDto } from './dto/set-radiology-status.dto';
import { RadiologyService } from './radiology.service';

@Controller('radiology-records')
export class RadiologyController {
  constructor(private readonly radiology: RadiologyService) {}

  @Roles('DOCTOR', 'ADMIN')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  attach(@Body() dto: CreateRadiologyRecordDto, @CurrentAuth() auth: AuthContext) {
    return this.radiology.attach(dto, auth);
  }

  @Roles('DOCTOR', 'ADMIN')
  @Patch(':recordId/impression')
  replaceImpression(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: ReplaceImpressionDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.radiology.replaceImpression(recordId, dto.impression, auth);
  }

  @Roles('DOCTOR', 'ADMIN')
  @Patch(':recordId/status')
  setStatus(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: SetRadiologyStatusDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.radiology.setStatus(recordId, dto.status, auth);
  }
}

@Controller('patients')
export class RadiologyListController {
  constructor(private readonly radiology: RadiologyService) {}

  @Roles('PATIENT', 'DOCTOR', 'ADMIN')
  @AuditsClinicalAccess('RADIOLOGY_RECORD')
  @Get(':patientId/radiology-records')
  list(
    @Param('patientId', new ParseUUIDPipe({ version: '4' })) patientId: string,
    @Query() query: ListRadiologyRecordsQueryDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.radiology.list(patientId, query, auth);
  }
}
