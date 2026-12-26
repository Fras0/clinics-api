import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import type { Role } from '@prisma/client';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';

/**
 * Role-declared capability probe (contracts/rbac-http-api.md, research D8):
 * exercises the full four-role matrix over real HTTP without inventing
 * business endpoints. NOT marked @Public — the class-level @Public on the
 * sibling DemoController would override method-level metadata; protected by
 * default like any business route.
 */
@ApiTags('demo')
@ApiBearerAuth()
@Controller('demo')
export class DemoRbacController {
  @Roles('ADMIN')
  @Get('admin-only')
  @ApiOperation({
    summary: 'Probe an admin-only capability',
    description: 'Requires a session credential. Roles: ADMIN.',
  })
  adminOnly(@CurrentAuth() auth: AuthContext): { ok: true; role: Role } {
    return { ok: true, role: auth.role };
  }
}
