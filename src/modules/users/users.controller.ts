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

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { requireTenantId, TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CannotResetSelfError } from '../auth/errors';
import { PasswordResetService } from '../auth/password-reset.service';
import { CreateStaffUserDto } from './dto/create-staff-user.dto';
import { ListUsersQueryDto } from './dto/list-users.query-dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@TenantScoped()
@Roles('ADMIN')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Provision an ADMIN, DOCTOR, or RECEPTIONIST account in the current tenant' })
  @ApiResponse({ status: 201, description: 'Staff account provisioned' })
  @ApiResponse({ status: 409, description: 'Email already taken in this tenant' })
  async provisionStaff(@CurrentAuth() auth: AuthContext, @Body() body: CreateStaffUserDto) {
    return this.users.provisionStaff(auth, body);
  }

  @Get()
  @ApiOperation({ summary: 'List users within the current tenant with optional filters' })
  @ApiResponse({ status: 200, description: 'Paginated tenant user list' })
  async list(@CurrentAuth() auth: AuthContext, @Query() query: ListUsersQueryDto) {
    return this.users.listTenantUsers(auth, query);
  }

  @Patch(':userId/status')
  @ApiOperation({ summary: 'Suspend or reactivate a user account in the current tenant' })
  @ApiResponse({ status: 200, description: 'Updated user summary' })
  @ApiResponse({ status: 400, description: 'Cannot suspend own account' })
  @ApiResponse({ status: 404, description: 'User not found in tenant' })
  async updateStatus(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: UpdateUserStatusDto,
  ) {
    return this.users.updateUserStatus(auth, userId, body.status);
  }

  @Post(':userId/password-reset-token')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Issue a single-use 30-minute password reset token for another tenant user' })
  @ApiResponse({ status: 201, description: 'Reset token issued once' })
  @ApiResponse({ status: 400, description: 'Cannot issue reset token for self' })
  @ApiResponse({ status: 404, description: 'User not found in tenant' })
  async issuePasswordResetToken(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    const tenantId = requireTenantId(auth);
    if (userId === auth.userId) {
      throw new CannotResetSelfError();
    }
    await this.users.assertUserInTenant(tenantId, userId);
    return this.passwordReset.issueToken(userId);
  }
}
