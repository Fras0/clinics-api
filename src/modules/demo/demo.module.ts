import { Module } from '@nestjs/common';

import { DemoController } from './demo.controller';

/**
 * Mounted ONLY when NODE_ENV !== production (see AppModule) — exists purely to
 * exercise validation and fault paths in Phase 0.
 */
@Module({
  controllers: [DemoController],
})
export class DemoModule {}
