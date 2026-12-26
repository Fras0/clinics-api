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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuditsClinicalAccess } from '../../common/audit/clinical-audit.decorator';
import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { DismissFollowUpDto } from './dto/dismiss-follow-up.dto';
import { FlagFollowUpDto } from './dto/flag-follow-up.dto';
import { LinkFollowUpDto } from './dto/link-follow-up.dto';
import { PendingFollowUpsQueryDto } from './dto/pending-follow-ups.query-dto';
import { FollowUpLinkService } from './follow-up-link.service';
import { FollowUpsService } from './follow-ups.service';

@ApiTags('follow-ups')
@ApiBearerAuth()
@Controller()
export class FollowUpsController {
  constructor(
    private readonly followUps: FollowUpsService,
    private readonly link: FollowUpLinkService,
  ) {}

  @Roles('DOCTOR')
  @Post('medical-records/:recordId/follow-up')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Flag a follow-up from a medical record',
    description: 'Requires a session credential. Roles: DOCTOR.',
  })
  flag(
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: FlagFollowUpDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.followUps.flag(recordId, dto, auth);
  }

  @Roles('RECEPTIONIST', 'ADMIN', 'DOCTOR')
  @Get('follow-ups/pending')
  @ApiOperation({
    summary: 'List pending follow-ups',
    description: 'Requires a session credential. Roles: RECEPTIONIST, ADMIN, DOCTOR.',
  })
  listPending(@Query() query: PendingFollowUpsQueryDto, @CurrentAuth() auth: AuthContext) {
    return this.followUps.listPending(query, auth);
  }

  @Roles('RECEPTIONIST', 'ADMIN', 'PATIENT')
  @Post('follow-ups/:followUpId/link')
  @ApiOperation({
    summary: 'Link a follow-up to an appointment',
    description: 'Requires a session credential. Roles: RECEPTIONIST, ADMIN, PATIENT.',
  })
  linkFollowUp(
    @Param('followUpId', new ParseUUIDPipe({ version: '4' })) followUpId: string,
    @Body() dto: LinkFollowUpDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.link.link(followUpId, dto, auth);
  }

  @Roles('DOCTOR', 'ADMIN')
  @Patch('follow-ups/:followUpId/dismiss')
  @ApiOperation({
    summary: 'Dismiss a follow-up',
    description: 'Requires a session credential. Roles: DOCTOR, ADMIN.',
  })
  dismiss(
    @Param('followUpId', new ParseUUIDPipe({ version: '4' })) followUpId: string,
    @Body() dto: DismissFollowUpDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.followUps.dismiss(followUpId, dto, auth);
  }

  @AuditsClinicalAccess('FOLLOW_UP')
  @Get('follow-ups/:followUpId')
  @ApiOperation({
    summary: 'Read a follow-up',
    description: 'Requires a session credential.',
  })
  getById(
    @Param('followUpId', new ParseUUIDPipe({ version: '4' })) followUpId: string,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.followUps.getById(followUpId, auth);
  }
}
