import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  requireTenantId,
  TenantScoped,
} from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ForbiddenAccessError } from '../auth/errors';
import { AssignClinicsDto } from './dto/assign-clinics.dto';
import { ReceptionistAssignmentsService } from './receptionist-assignments.service';

@ApiTags('clinics')
@ApiBearerAuth()
@TenantScoped()
@Controller('receptionists')
export class ReceptionistAssignmentsController {
  constructor(private readonly assignments: ReceptionistAssignmentsService) {}

  @Roles('ADMIN')
  @Put(':userId/clinics')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Replace a receptionist clinic assignment list',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  async replace(
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
    @Body() dto: AssignClinicsDto,
    @CurrentAuth() auth: AuthContext,
  ): Promise<{ userId: string; clinicIds: readonly string[] }> {
    const clinicIds = await this.assignments.replaceAssignments(userId, dto.clinicIds, auth);
    return { userId, clinicIds };
  }

  @Get(':userId/clinics')
  @ApiOperation({
    summary: 'List a receptionist clinic assignments',
    description: 'Requires a session credential. Roles: ADMIN, or the receptionist reading their own assignments.',
  })
  async list(
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<{ userId: string; clinicIds: readonly string[] }> {
    requireTenantId(auth);
    const mayRead =
      auth.role === 'ADMIN' || (auth.role === 'RECEPTIONIST' && auth.userId === userId);
    if (!mayRead) {
      throw new ForbiddenAccessError();
    }
    const clinicIds = await this.assignments.listAssignments(userId, auth);
    return { userId, clinicIds };
  }
}
