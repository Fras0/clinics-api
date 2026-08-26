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

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ForbiddenAccessError } from '../auth/errors';
import { AssignClinicsDto } from './dto/assign-clinics.dto';
import { ReceptionistAssignmentsService } from './receptionist-assignments.service';

@Controller('receptionists')
export class ReceptionistAssignmentsController {
  constructor(private readonly assignments: ReceptionistAssignmentsService) {}

  @Roles('ADMIN')
  @Put(':userId/clinics')
  @HttpCode(HttpStatus.OK)
  async replace(
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
    @Body() dto: AssignClinicsDto,
    @CurrentAuth() auth: AuthContext,
  ): Promise<{ userId: string; clinicIds: readonly string[] }> {
    const clinicIds = await this.assignments.replaceAssignments(userId, dto.clinicIds, auth);
    return { userId, clinicIds };
  }

  @Get(':userId/clinics')
  async list(
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<{ userId: string; clinicIds: readonly string[] }> {
    const mayRead =
      auth.role === 'ADMIN' || (auth.role === 'RECEPTIONIST' && auth.userId === userId);
    if (!mayRead) {
      throw new ForbiddenAccessError();
    }
    const clinicIds = await this.assignments.listAssignments(userId);
    return { userId, clinicIds };
  }
}
