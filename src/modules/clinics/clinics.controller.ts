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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ClinicsService } from './clinics.service';
import { CreateClinicDto } from './dto/create-clinic.dto';
import { ListClinicsQueryDto } from './dto/list-clinics.query-dto';
import { UpdateClinicDto } from './dto/update-clinic.dto';

@ApiTags('clinics')
@ApiBearerAuth()
@TenantScoped()
@Controller('clinics')
export class ClinicsController {
  constructor(private readonly clinics: ClinicsService) {}

  @Roles('ADMIN')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a clinic',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  create(@Body() dto: CreateClinicDto, @CurrentAuth() auth: AuthContext) {
    return this.clinics.create(dto, auth);
  }

  @Get()
  @ApiOperation({
    summary: 'List clinics',
    description: 'Requires a session credential.',
  })
  list(@Query() query: ListClinicsQueryDto, @CurrentAuth() auth: AuthContext) {
    return this.clinics.list(query, auth);
  }

  @Get(':clinicId')
  @ApiOperation({
    summary: 'Read one clinic',
    description: 'Requires a session credential.',
  })
  getById(
    @Param('clinicId', new ParseUUIDPipe({ version: '4' })) clinicId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.clinics.getById(clinicId, auth);
  }

  @Roles('ADMIN')
  @Patch(':clinicId')
  @ApiOperation({
    summary: 'Update a clinic',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  update(
    @Param('clinicId', new ParseUUIDPipe({ version: '4' })) clinicId: string,
    @Body() dto: UpdateClinicDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.clinics.update(clinicId, dto, auth);
  }
}
