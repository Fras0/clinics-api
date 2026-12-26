import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { I18nService } from 'nestjs-i18n';
import { Observable } from 'rxjs';
import type { Response } from 'express';

import { resolveRequestLocale } from '../locale';

export type ErrorCategory =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'INTERNAL_SERVER_ERROR'
  | 'AUTHENTICATION_ERROR'
  | 'CONFLICT'
  | 'FORBIDDEN'
  | 'SERVICE_UNAVAILABLE'
  | 'RATE_LIMITED';

const CATEGORY_VALUES: ReadonlySet<string> = new Set<string>([
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'INTERNAL_SERVER_ERROR',
  'AUTHENTICATION_ERROR',
  'CONFLICT',
  'FORBIDDEN',
  'SERVICE_UNAVAILABLE',
  'RATE_LIMITED',
]);

const UNPARSEABLE_BODY_SIGNATURES: readonly RegExp[] = [
  /unexpected token/i,
  /in JSON at position/i,
  /malformed/i,
  /entity\.parse\.failed/i,
];

interface Envelope {
  statusCode: number;
  message: string | string[];
  error: ErrorCategory;
  timestamp: string;
  path: string;
  details?: unknown;
}

const FALLBACK_TEXT: Record<string, string> = {
  NOT_FOUND: 'The requested resource was not found',
  INTERNAL_SERVER_ERROR: 'An unexpected internal error occurred',
  VALIDATION_ERROR: 'The request could not be validated',
  AUTHENTICATION_ERROR: 'Authentication is required and was not provided or is invalid',
  CONFLICT: 'The request conflicts with the current state of the resource',
  FORBIDDEN: 'You do not have permission to perform this action',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable',
  RATE_LIMITED: 'Too many requests. Try again shortly.',
};

/**
 * Structural contract for typed domain errors (the modules' errors.ts files):
 * they carry their own message key and HTTP mapping so the filter can render
 * the localized envelope without importing domain modules.
 */
interface LocalizedDomainError {
  readonly i18nKey: string;
  readonly httpStatus: number;
  readonly errorCategory: ErrorCategory;
  readonly details?: unknown;
}

function isLocalizedDomainError(exception: unknown): exception is LocalizedDomainError {
  if (!(exception instanceof Error)) {
    return false;
  }
  const candidate = exception as Partial<LocalizedDomainError>;
  return (
    typeof candidate.i18nKey === 'string' &&
    typeof candidate.httpStatus === 'number' &&
    candidate.errorCategory !== undefined &&
    CATEGORY_VALUES.has(candidate.errorCategory)
  );
}

function isBodyParserSyntaxError(exception: unknown): boolean {
  if (!(exception instanceof SyntaxError)) {
    return false;
  }
  const candidate = exception as SyntaxError & { status?: unknown; type?: unknown };
  return (
    candidate.status === 400 ||
    candidate.status === HttpStatus.BAD_REQUEST ||
    candidate.type === 'entity.parse.failed'
  );
}

/**
 * Produces the uniform error envelope for EVERY client-facing failure
 * (contracts/errors.md): validation failures, business exceptions, unknown
 * routes, unparseable bodies, and unexpected internal faults.
 *
 * No stack traces or engine diagnostics ever reach the client (FR-021) —
 * unexpected faults are logged server-side only and answered with a generic,
 * localized message. If translation itself fails, a minimal English fallback
 * envelope is still emitted.
 */
@Injectable()
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  constructor(private readonly i18n: I18nService) {}

  async catch(exception: unknown, host: ArgumentsHost): Promise<void> {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<
      { originalUrl?: string; url?: string } & Parameters<typeof resolveRequestLocale>[0]
    >();

    let envelope: Envelope;
    try {
      const lang = resolveRequestLocale(request);
      envelope = await this.buildEnvelope(
        exception,
        lang,
        request.originalUrl ?? request.url ?? '/',
      );
    } catch (productionError) {
      // Never fail to answer the client — emit a minimal English fallback envelope.
      this.logger.error(`Error while producing error response: ${String(productionError)}`);
      envelope = {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: FALLBACK_TEXT['INTERNAL_SERVER_ERROR'] ?? 'An unexpected internal error occurred',
        error: 'INTERNAL_SERVER_ERROR',
        timestamp: new Date().toISOString(),
        path: request.originalUrl ?? request.url ?? '/',
      };
    }
    const retryAfterSeconds = retryAfterSecondsOf(envelope.details);
    if (retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(retryAfterSeconds));
    }
    response.status(envelope.statusCode).json(envelope);
  }

  private async buildEnvelope(exception: unknown, lang: string, path: string): Promise<Envelope> {
    const base = {
      timestamp: new Date().toISOString(),
      path,
    };

    if (isBodyParserSyntaxError(exception)) {
      return {
        ...base,
        statusCode: HttpStatus.BAD_REQUEST,
        message: await this.translate('errors.unparseableBody', lang),
        error: 'VALIDATION_ERROR',
      };
    }

    if (isLocalizedDomainError(exception)) {
      return {
        ...base,
        statusCode: exception.httpStatus,
        message: await this.translate(
          `errors.${exception.i18nKey}`,
          lang,
          interpolationArgs(exception.details),
        ),
        error: exception.errorCategory,
        ...(exception.details !== undefined ? { details: exception.details } : {}),
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();

      // Bodies already categorized by our own pipe/filter/guard carry a
      // taxonomy label; `messageKey` payloads are localized here; framework
      // defaults ('Bad Request', 'Not Found') are re-mapped below.
      if (
        typeof payload === 'object' &&
        payload !== null &&
        'error' in payload &&
        CATEGORY_VALUES.has(String((payload as { error?: unknown }).error))
      ) {
        const categorized = payload as {
          message?: string | string[];
          messageKey?: string;
          error?: ErrorCategory;
        };
        const passthrough = categorized.message;
        return {
          ...base,
          statusCode: status,
          message:
            typeof passthrough === 'string' || Array.isArray(passthrough)
              ? passthrough
              : typeof categorized.messageKey === 'string'
                ? await this.translate(`errors.${categorized.messageKey}`, lang)
                : await this.translate('errors.internal', lang),
          error: categorized.error as ErrorCategory,
        };
      }

      const rawMessage =
        typeof payload === 'string'
          ? payload
          : ((payload as { message?: string | string[] }).message ?? '');

      switch (status) {
        case HttpStatus.NOT_FOUND:
          return {
            ...base,
            statusCode: status,
            message: await this.translate('errors.notFound', lang),
            error: 'NOT_FOUND',
          };
        case HttpStatus.BAD_REQUEST: {
          const text = typeof rawMessage === 'string' ? rawMessage : JSON.stringify(rawMessage);
          const unparseable = UNPARSEABLE_BODY_SIGNATURES.some((sig) => sig.test(text));
          return {
            ...base,
            statusCode: status,
            message: unparseable
              ? await this.translate('errors.unparseableBody', lang)
              : (rawMessage as string | string[]),
            error: 'VALIDATION_ERROR',
          };
        }
        default:
          return {
            ...base,
            statusCode: status >= 400 && status < 500 ? status : HttpStatus.INTERNAL_SERVER_ERROR,
            message: await this.translate('errors.internal', lang),
            error: 'INTERNAL_SERVER_ERROR',
          };
      }
    }

    // Unexpected fault: log server-side with full detail, respond generically.
    const detail =
      exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
    this.logger.error(`Unhandled exception: ${detail}`);
    return {
      ...base,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: await this.translate('errors.internal', lang),
      error: 'INTERNAL_SERVER_ERROR',
    };
  }

  private async translate(
    key: string,
    lang: string,
    args?: Record<string, string | number>,
  ): Promise<string> {
    try {
      const result = this.i18n.translate(key, { lang, args }) as
        string | Promise<string> | Observable<string>;
      const text = result instanceof Observable ? await firstValueFromCompat(result) : await result;
      if (typeof text === 'string' && text.length > 0 && text !== key) {
        return text;
      }
    } catch (translationError) {
      this.logger.warn(`Translation failed for ${key}: ${String(translationError)}`);
    }
    return (
      FALLBACK_TEXT[key] ??
      FALLBACK_TEXT['INTERNAL_SERVER_ERROR'] ??
      'An unexpected internal error occurred'
    );
  }
}

function retryAfterSecondsOf(details: unknown): number | undefined {
  if (details === null || typeof details !== 'object') {
    return undefined;
  }
  const value = (details as { retryAfterSeconds?: unknown }).retryAfterSeconds;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return undefined;
  }
  return value;
}

function interpolationArgs(details: unknown): Record<string, string | number> | undefined {
  const retryAfterSeconds = retryAfterSecondsOf(details);
  if (retryAfterSeconds === undefined) {
    return undefined;
  }
  return { retryAfterSeconds };
}

async function firstValueFromCompat(source: Observable<string>): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    source.subscribe({
      next: (value) => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      },
      error: (err) => reject(err instanceof Error ? err : new Error(String(err))),
      complete: () => {
        if (!settled) {
          settled = true;
          reject(new Error('Translation observable completed without value'));
        }
      },
    });
  });
}
