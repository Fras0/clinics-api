import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CreateLateEntryGrantDto } from './dto/create-late-entry-grant.dto';
import { LateEntryService } from './late-entry.service';

@Controller('appointments')
export class LateEntryController {
  constructor(private readonly lateEntry: LateEntryService) {}

  @Roles('ADMIN')
  @Post(':appointmentId/late-entry-grant')
  @HttpCode(HttpStatus.CREATED)
  issueGrant(
    @Param('appointmentId', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
    @Body() dto: CreateLateEntryGrantDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.lateEntry.issueGrant(appointmentId, dto, auth);
  }
}
