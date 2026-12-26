import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from '../../common/decorators/public.decorator';
import { DemoValidateDto } from './dto/demo-validate.dto';

const INTERNAL_FAULT_MARKER = 'SECRET_INTERNAL_DETAIL_DO_NOT_LEAK';

/**
 * Development/test-only routes used by the error-envelope contract suite (T024)
 * and quickstart scenario 4. NEVER mounted when NODE_ENV=production.
 */
@ApiTags('demo')
@Controller('demo')
@Public()
export class DemoController {
  @Post('validate')
  @ApiOperation({
    summary: 'Validate a demo payload',
    description: 'Public development route. No session credential is required.',
  })
  validate(@Body() dto: DemoValidateDto): { received: { email: string; age: number } } {
    return { received: { email: dto.email, age: dto.age } };
  }

  @Get('fault')
  @ApiOperation({
    summary: 'Trigger a demo internal fault',
    description: 'Public development route. No session credential is required.',
  })
  fault(): never {
    throw new Error(INTERNAL_FAULT_MARKER);
  }
}
