import { Global, Module } from '@nestjs/common';

import { DistributedLockService } from './distributed-lock.service';
import { CacheService, REDIS_CLIENT, RedisService } from './redis.service';

/**
 * Typed injection token for the revocation-store port (contracts/
 * internal-services.md `RevocationStore`): bound to `CacheService`, whose
 * set/get surface satisfies the port. Keeps consumers (and their unit specs)
 * free of any direct ioredis coupling.
 */
export const CACHE_STORE = Symbol('CACHE_STORE');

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
    {
      provide: CACHE_STORE,
      useExisting: CacheService,
    },
  ],
  exports: [RedisService, REDIS_CLIENT, CacheService, CACHE_STORE, DistributedLockService],
})
export class RedisModule {}
