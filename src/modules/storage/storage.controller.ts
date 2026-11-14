import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ConfirmFileDto } from './dto/confirm-file.dto';
import { CreateUploadPermissionDto } from './dto/create-upload-permission.dto';
import { StorageService } from './storage.service';

@Controller('storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Roles('DOCTOR', 'ADMIN', 'RECEPTIONIST')
  @Post('upload-permissions')
  @HttpCode(HttpStatus.CREATED)
  createUploadPermission(@Body() dto: CreateUploadPermissionDto, @CurrentAuth() auth: AuthContext) {
    return this.storage.createUploadPermission(dto, auth);
  }

  @Roles('DOCTOR', 'ADMIN', 'RECEPTIONIST')
  @Post('files/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@Body() dto: ConfirmFileDto, @CurrentAuth() auth: AuthContext) {
    return this.storage.confirm(dto, auth);
  }
}
