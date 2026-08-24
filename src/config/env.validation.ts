import { z } from 'zod';

import { envSchema, type EnvironmentVariables } from './env.schema';

/**
 * Aggregate environment validation (FR-001 / SC-001): parses the whole environment
 * once and, on failure, reports EVERY offending setting together — never
 * first-error-only.
 */
export class EnvironmentValidationError extends Error {
  constructor(readonly issues: readonly string[]) {
    super('Environment validation failed');
    this.name = 'EnvironmentValidationError';
  }
}

function formatIssue(issue: z.ZodIssue): string {
  const field = issue.path.length > 0 ? issue.path.join('.') : '(unknown setting)';
  return `  - ${field}: ${issue.message}`;
}

export function formatValidationReport(error: EnvironmentValidationError): string {
  return [
    `${error.message} — ${error.issues.length} offending setting(s):`,
    ...error.issues,
    'Fix the listed settings and start the service again.',
  ].join('\n');
}

export function parseEnvironment(env: Record<string, unknown>): EnvironmentVariables {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new EnvironmentValidationError(parsed.error.issues.map(formatIssue));
  }
  return parsed.data;
}
