import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

import { setRequestIdOnActiveSpan, startRequestSpan } from '../../observability/otel';
import { runWithRequestContext } from './request-context';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function resolveRequestId(headerValue: string | undefined): string {
  if (headerValue !== undefined && REQUEST_ID_PATTERN.test(headerValue)) {
    return headerValue;
  }
  return randomUUID();
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = resolveRequestId(incoming);
  res.setHeader('X-Request-Id', requestId);
  (req as Request & { requestId?: string }).requestId = requestId;
  runWithRequestContext({ requestId }, () => {
    const span = startRequestSpan(requestId);
    setRequestIdOnActiveSpan(requestId);
    res.on('finish', () => {
      span.end();
    });
    next();
  });
}
