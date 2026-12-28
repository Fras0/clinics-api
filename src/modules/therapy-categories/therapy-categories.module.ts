import { Module } from '@nestjs/common';

import { TherapyCategoriesController } from './therapy-categories.controller';
import { TherapyCategoriesService } from './therapy-categories.service';

@Module({
  controllers: [TherapyCategoriesController],
  providers: [TherapyCategoriesService],
  exports: [TherapyCategoriesService],
})
export class TherapyCategoriesModule {}
