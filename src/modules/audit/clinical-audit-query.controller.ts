import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { ClinicalAuditQueryService } from './clinical-audit-query.service';
import { ListClinicalAccessAuditsQueryDto } from './dto/list-clinical-access-audits.query-dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/clinical-access-audits')
export class ClinicalAuditQueryController {
  constructor(private readonly audits: ClinicalAuditQueryService) {}

  @Roles('ADMIN')
  @Get()
  @ApiOperation({
    summary: 'List clinical-access audit entries',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  list(@Query() query: ListClinicalAccessAuditsQueryDto, @CurrentAuth() auth: AuthContext) {
    return this.audits.list(auth, query);
  }
}
