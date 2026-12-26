import type { ErrorCategory } from '../filters/http-exception.filter';

export abstract class RateLimitDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;
  readonly details?: unknown;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class RateLimitExceededError extends RateLimitDomainError {
  readonly i18nKey = 'rateLimit.exceeded';
  readonly httpStatus = 429;
  readonly errorCategory = 'RATE_LIMITED' as const;
  override readonly details: { retryAfterSeconds: number };

  constructor(retryAfterSeconds: number) {
    super('rate limit exceeded');
    this.details = { retryAfterSeconds };
  }
}

export class RateLimitUnavailableError extends RateLimitDomainError {
  readonly i18nKey = 'rateLimit.unavailable';
  readonly httpStatus = 503;
  readonly errorCategory = 'SERVICE_UNAVAILABLE' as const;

  constructor() {
    super('rate limit counting unavailable');
  }
}

export class DocsUnavailableError extends RateLimitDomainError {
  readonly i18nKey = 'docs.unavailable';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('API documentation is not available');
  }
}
