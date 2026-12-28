import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { AvailableSlotsQueryDto } from './dto/available-slots.query-dto';
import { SlotsService } from './slots.service';

@ApiTags('scheduling')
@ApiBearerAuth()
@TenantScoped()
@Controller('doctors')
export class SlotsController {
  constructor(private readonly slots: SlotsService) {}

  @Get(':doctorId/available-slots')
  @ApiOperation({
    summary: 'List available slots for a doctor',
    description: 'Requires a session credential.',
  })
  availableSlots(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Query() query: AvailableSlotsQueryDto,
    @CurrentAuth() auth: AuthContext,
  ) {
    return this.slots.availableSlots(
      {
        doctorId,
        clinicId: query.clinicId,
        date: query.date,
      },
      auth,
    );
  }
}
