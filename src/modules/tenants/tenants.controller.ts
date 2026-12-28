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
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { Roles } from '../../common/decorators/roles.decorator';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { ListTenantsQueryDto } from './dto/list-tenants.query-dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { TenantsService } from './tenants.service';

@ApiTags('Platform Tenants')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('platform/tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Atomically provision a new practice tenant and its initial ADMIN' })
  @ApiResponse({ status: 201, description: 'Tenant and initial admin created' })
  @ApiResponse({ status: 409, description: 'Tenant slug already taken' })
  async create(@Body() body: CreateTenantDto) {
    return this.tenants.createTenant(body);
  }

  @Get()
  @ApiOperation({ summary: 'List practice tenants with optional status and search filters' })
  @ApiResponse({ status: 200, description: 'Paginated list of tenants' })
  async list(@Query() query: ListTenantsQueryDto) {
    return this.tenants.listTenants(query);
  }

  @Get(':tenantId')
  @ApiOperation({ summary: 'Retrieve details for a single practice tenant' })
  @ApiResponse({ status: 200, description: 'Tenant details' })
  @ApiResponse({ status: 404, description: 'Tenant not found' })
  async getById(@Param('tenantId', new ParseUUIDPipe()) tenantId: string) {
    return this.tenants.getTenant(tenantId);
  }

  @Patch(':tenantId')
  @ApiOperation({ summary: 'Rename or suspend/reactivate a practice tenant' })
  @ApiResponse({ status: 200, description: 'Updated tenant details' })
  @ApiResponse({ status: 404, description: 'Tenant not found' })
  async update(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() body: UpdateTenantDto,
  ) {
    return this.tenants.updateTenant(tenantId, body);
  }

  @Post(':tenantId/admins/:userId/password-reset-token')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Issue a single-use 30-minute password reset token for a tenant ADMIN account',
  })
  @ApiResponse({ status: 201, description: 'Reset token issued once' })
  @ApiResponse({ status: 403, description: 'Target user is not a tenant ADMIN' })
  @ApiResponse({ status: 404, description: 'Tenant or user not found' })
  async issueAdminPasswordResetToken(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return this.tenants.issueAdminPasswordResetToken(tenantId, userId);
  }
}
