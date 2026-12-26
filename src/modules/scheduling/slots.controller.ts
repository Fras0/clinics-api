import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AvailableSlotsQueryDto } from './dto/available-slots.query-dto';
import { SlotsService } from './slots.service';

@ApiTags('scheduling')
@ApiBearerAuth()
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
  ) {
    return this.slots.availableSlots({
      doctorId,
      clinicId: query.clinicId,
      date: query.date,
    });
  }
}
