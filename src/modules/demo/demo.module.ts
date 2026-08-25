import { Module } from '@nestjs/common';

import { DemoController } from './demo.controller';
import { DemoRbacController } from './demo-rbac.controller';

/**
 * Mounted ONLY when NODE_ENV !== production (see AppModule) — exists purely to
 * exercise validation and fault paths (Phase 0) and the RBAC role matrix
 * (004) in test/development environments.
 */
@Module({
  controllers: [DemoController, DemoRbacController],
})
export class DemoModule {}
