import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';

import { AvailableSlotsQueryDto } from './dto/available-slots.query-dto';
import { SlotsService } from './slots.service';

@Controller('doctors')
export class SlotsController {
  constructor(private readonly slots: SlotsService) {}

  @Get(':doctorId/available-slots')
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
