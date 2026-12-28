import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { DoctorsService } from './doctors.service';
import { CreateDoctorDto } from './dto/create-doctor.dto';
import { ListDoctorsQueryDto } from './dto/list-doctors.query-dto';
import { UpdateDoctorDto } from './dto/update-doctor.dto';

@ApiTags('Doctors')
@ApiBearerAuth()
@TenantScoped()
@Controller('doctors')
export class DoctorsController {
  constructor(private readonly doctors: DoctorsService) {}

  @Get()
  @ApiOperation({ summary: 'List tenant doctors with filters and batched workload metrics' })
  @ApiResponse({ status: 200, description: 'Paginated doctors directory' })
  async list(@CurrentAuth() auth: AuthContext, @Query() query: ListDoctorsQueryDto) {
    return this.doctors.list(auth, query);
  }

  @Post()
  @Roles('ADMIN')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a doctor account and profile within the current tenant' })
  @ApiResponse({ status: 201, description: 'Doctor created' })
  @ApiResponse({ status: 409, description: 'Email already taken in this tenant' })
  async create(@CurrentAuth() auth: AuthContext, @Body() body: CreateDoctorDto) {
    return this.doctors.create(auth, body);
  }

  @Get(':doctorId')
  @ApiOperation({
    summary: 'Get doctor details (omits assignedPatients for PATIENT callers)',
  })
  @ApiResponse({ status: 200, description: 'Doctor details' })
  @ApiResponse({ status: 404, description: 'Doctor not found' })
  async getById(
    @CurrentAuth() auth: AuthContext,
    @Param('doctorId', new ParseUUIDPipe()) doctorId: string,
  ) {
    return this.doctors.getById(auth, doctorId);
  }

  @Patch(':doctorId')
  @Roles('ADMIN', 'DOCTOR')
  @ApiOperation({ summary: 'Update a doctor profile (self-doctor limited to phone, bio, status)' })
  @ApiResponse({ status: 200, description: 'Doctor profile updated' })
  @ApiResponse({ status: 403, description: 'Update forbidden for caller or fields' })
  @ApiResponse({ status: 404, description: 'Doctor not found' })
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('doctorId', new ParseUUIDPipe()) doctorId: string,
    @Body() body: UpdateDoctorDto,
  ) {
    return this.doctors.update(auth, doctorId, body);
  }

  @Delete(':doctorId')
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Safely deactivate (suspend) a doctor if no future active appointments exist',
  })
  @ApiResponse({ status: 200, description: 'Doctor suspended and active sessions deleted' })
  @ApiResponse({ status: 404, description: 'Doctor not found' })
  @ApiResponse({ status: 409, description: 'Doctor has upcoming active appointments' })
  async deactivate(
    @CurrentAuth() auth: AuthContext,
    @Param('doctorId', new ParseUUIDPipe()) doctorId: string,
  ) {
    return this.doctors.deactivate(auth, doctorId);
  }
}
