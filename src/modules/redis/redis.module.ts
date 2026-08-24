import { Global, Module } from '@nestjs/common';

import { DistributedLockService } from './distributed-lock.service';
import { CacheService, REDIS_CLIENT, RedisService } from './redis.service';

@Global()
@Module({
  providers: [
    RedisService,
    {
      provide: REDIS_CLIENT,
      useFactory: (redisService: RedisService) => redisService.client,
      inject: [RedisService],
    },
    CacheService,
    DistributedLockService,
  ],
  exports: [RedisService, REDIS_CLIENT, CacheService, DistributedLockService],
})
export class RedisModule {}
