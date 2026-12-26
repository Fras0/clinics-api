import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CreateLateEntryGrantDto } from './dto/create-late-entry-grant.dto';
import { LateEntryService } from './late-entry.service';

@ApiTags('medical-records')
@ApiBearerAuth()
@Controller('appointments')
export class LateEntryController {
  constructor(private readonly lateEntry: LateEntryService) {}

  @Roles('ADMIN')
  @Post(':appointmentId/late-entry-grant')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Issue a late-entry grant',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  issueGrant(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: CreateLateEntryGrantDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.lateEntry.issueGrant(appointmentId, dto, auth);
  }
}
