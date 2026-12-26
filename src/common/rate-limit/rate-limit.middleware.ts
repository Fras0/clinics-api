import { Inject, Injectable, Logger, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { CacheStoreUnavailableError } from '../../modules/redis/errors';
import { normalizeClientAddress } from './client-address';
import { RateLimitExceededError, RateLimitUnavailableError } from './errors';
import { classifyRequest } from './rate-limit.classify';
import { RateLimitService } from './rate-limit.service';

@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RateLimitMiddleware.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: ApplicationConfiguration,
    private readonly rateLimit: RateLimitService,
  ) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    if (!this.config.rateLimitEnabled) {
      next();
      return;
    }

    const path = req.originalUrl ?? req.url ?? '/';
    const bucket = classifyRequest(req.method, path);
    if (bucket === 'skip') {
      next();
      return;
    }

    const client = normalizeClientAddress(req.ip ?? '');
    try {
      if (bucket === 'credential') {
        const result = await this.rateLimit.consumeCredentialAttempt(client, Date.now());
        if (!result.allowed) {
          this.refuse(client, result.refusedBucket ?? 'credential', result.retryAfterSeconds, next);
          return;
        }
        next();
        return;
      }

      const result = await this.rateLimit.consume(bucket, client, Date.now());
      if (!result.allowed) {
        this.refuse(client, bucket, result.retryAfterSeconds, next);
        return;
      }
      next();
    } catch (error) {
      if (error instanceof CacheStoreUnavailableError) {
        if (bucket === 'credential') {
          next(new RateLimitUnavailableError());
          return;
        }
        next();
        return;
      }
      next(error);
    }
  }

  private refuse(
    client: string,
    bucket: 'clinic' | 'credential' | 'catalog',
    retryAfterSeconds: number,
    next: NextFunction,
  ): void {
    this.logger.warn(`rate-limit exceeded client=${client} bucket=${bucket}`);
    next(new RateLimitExceededError(retryAfterSeconds));
  }
}
