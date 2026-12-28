import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ConfirmFileDto } from './dto/confirm-file.dto';
import { CreateUploadPermissionDto } from './dto/create-upload-permission.dto';
import { StorageService } from './storage.service';

@ApiTags('storage')
@ApiBearerAuth()
@TenantScoped()
@Controller('storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Roles('DOCTOR', 'ADMIN', 'RECEPTIONIST')
  @Post('upload-permissions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Issue a file upload permission',
    description: 'Requires a session credential. Roles: DOCTOR, ADMIN, RECEPTIONIST.',
  })
  createUploadPermission(@Body() dto: CreateUploadPermissionDto, @CurrentAuth() auth: AuthContext) {
    return this.storage.createUploadPermission(dto, auth);
  }

  @Roles('DOCTOR', 'ADMIN', 'RECEPTIONIST')
  @Post('files/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm a stored file',
    description: 'Requires a session credential. Roles: DOCTOR, ADMIN, RECEPTIONIST.',
  })
  confirm(@Body() dto: ConfirmFileDto, @CurrentAuth() auth: AuthContext) {
    return this.storage.confirm(dto, auth);
  }
}
