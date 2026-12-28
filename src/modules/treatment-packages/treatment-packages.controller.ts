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
import { CreateTreatmentPackageDto } from './dto/create-treatment-package.dto';
import { UpdateTreatmentPackageDto } from './dto/update-treatment-package.dto';
import { TreatmentPackagesService } from './treatment-packages.service';

@ApiTags('Treatment Packages')
@ApiBearerAuth()
@TenantScoped()
@Controller('treatment-packages')
export class TreatmentPackagesController {
  constructor(private readonly packages: TreatmentPackagesService) {}

  @Get()
  @ApiOperation({ summary: 'List treatment packages for the current tenant' })
  @ApiResponse({ status: 200, description: 'List of treatment packages' })
  async list(
    @CurrentAuth() auth: AuthContext,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.packages.list(auth, includeInactive === 'true');
  }

  @Post()
  @Roles('ADMIN')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a treatment package within the current tenant' })
  @ApiResponse({ status: 201, description: 'Treatment package created' })
  @ApiResponse({ status: 409, description: 'Package title already exists in this tenant' })
  async create(@CurrentAuth() auth: AuthContext, @Body() body: CreateTreatmentPackageDto) {
    return this.packages.create(auth, body);
  }

  @Patch(':packageId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Update a treatment package within the current tenant' })
  @ApiResponse({ status: 200, description: 'Treatment package updated' })
  @ApiResponse({ status: 404, description: 'Treatment package not found' })
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('packageId', new ParseUUIDPipe()) packageId: string,
    @Body() body: UpdateTreatmentPackageDto,
  ) {
    return this.packages.update(auth, packageId, body);
  }

  @Delete(':packageId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Delete or soft-deactivate a treatment package' })
  @ApiResponse({ status: 200, description: 'Treatment package deleted or deactivated' })
  @ApiResponse({ status: 404, description: 'Treatment package not found' })
  async remove(
    @CurrentAuth() auth: AuthContext,
    @Param('packageId', new ParseUUIDPipe()) packageId: string,
  ) {
    return this.packages.remove(auth, packageId);
  }
}
