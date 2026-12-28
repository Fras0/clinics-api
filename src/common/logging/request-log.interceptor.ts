import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';

import type { AuthContext } from '../guards/jwt-auth.guard';
import { JsonLogger } from './json-logger';
import { getRequestContext, setRequestAuthContext } from './request-context';

interface LoggedRequest extends Request {
  authContext?: AuthContext;
  requestId?: string;
}

@Injectable()
export class RequestLogInterceptor implements NestInterceptor {
  constructor(private readonly logger: JsonLogger) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<LoggedRequest>();
    const response = http.getResponse<Response>();
    const started = Date.now();
    const auth = request.authContext;
    if (auth !== undefined) {
      setRequestAuthContext({
        userId: auth.userId,
        tenantId: auth.tenantId,
        sessionId: auth.sessionId,
        credentialId: auth.jti,
      });
      trace.getActiveSpan()?.setAttribute('clinic.tenant_id', auth.tenantId ?? 'platform');
    }

    return next.handle().pipe(
      tap({
        next: () => this.writeCompletion(request, response, started),
        error: () => this.writeCompletion(request, response, started),
      }),
    );
  }

  private writeCompletion(request: LoggedRequest, response: Response, started: number): void {
    const requestId = request.requestId ?? getRequestContext()?.requestId;
    this.logger.writeEvent('info', 'request_completed', {
      requestId,
      method: request.method,
      route: request.originalUrl ?? request.url,
      statusCode: response.statusCode,
      durationMs: Date.now() - started,
    });
  }
}
