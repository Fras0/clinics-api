import type { LoggerService } from '@nestjs/common';
import { hostname } from 'node:os';

import { getRequestContext } from './request-context';

export interface JsonLoggerOptions {
  readonly instanceId?: string;
  readonly env: string;
}

const SENSITIVE_PATTERN =
  /(password|renewalToken|accessToken|authorization|clinical note|diagnosis|prescription)/i;

export class JsonLogger implements LoggerService {
  private readonly instance: string;
  private readonly env: string;

  constructor(options: JsonLoggerOptions) {
    this.instance = options.instanceId && options.instanceId.length > 0 ? options.instanceId : hostname();
    this.env = options.env;
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }

  debug?(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  verbose?(message: unknown, ...optionalParams: unknown[]): void {
    this.write('verbose', message, optionalParams);
  }

  writeEvent(level: string, event: string, fields: Record<string, unknown> = {}): void {
    this.emit({ level, event, ...fields });
  }

  private write(level: string, message: unknown, optionalParams: unknown[]): void {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    const context = optionalParams.find((value) => typeof value === 'string');
    this.emit({
      level,
      message: redact(text),
      ...(typeof context === 'string' ? { context } : {}),
      ...parseEventFields(text),
    });
  }

  private emit(fields: Record<string, unknown>): void {
    const request = getRequestContext();
    const line = {
      time: new Date().toISOString(),
      service: 'clinics-api',
      instance: this.instance,
      env: this.env,
      ...(request?.requestId !== undefined ? { requestId: request.requestId } : {}),
      ...(request?.tenantId !== undefined ? { tenantId: request.tenantId } : {}),
      ...(request?.userId !== undefined ? { userId: request.userId } : {}),
      ...(request?.sessionId !== undefined ? { sessionId: request.sessionId } : {}),
      ...(request?.credentialId !== undefined ? { credentialId: request.credentialId } : {}),
      ...fields,
    };
    process.stdout.write(`${JSON.stringify(line)}\n`);
  }
}

function redact(value: string): string {
  return SENSITIVE_PATTERN.test(value) ? '[redacted]' : value;
}

function parseEventFields(message: string): Record<string, string> {
  const eventMatch = /(?:^|\s)event=([^\s]+)/.exec(message);
  if (eventMatch?.[1] === undefined) {
    return {};
  }
  return { event: eventMatch[1] };
}
