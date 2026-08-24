import { spawn } from 'node:child_process';
import { join } from 'node:path';

interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  output: string;
  elapsedMs: number;
}

function runServer(envOverrides: Record<string, string | undefined>): Promise<RunResult> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const [key, value] of Object.entries(envOverrides)) {
      if (value === undefined) {
        delete env[key];
      } else {
        env[key] = value;
      }
    }
    const child = spawn(process.execPath, [join('dist', 'main.js')], {
      cwd: process.cwd(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 15_000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, output, elapsedMs: Date.now() - startedAt });
    });
  });
}

/**
 * US1-1 / SC-001: Misconfigured startup must abort non-zero within 10 s with ONE
 * aggregate report naming EVERY offending setting — never first-error-only.
 */
describe('startup configuration validation (e2e)', () => {
  jest.setTimeout(30_000);

  it('aborts non-zero within 10 s with a single aggregate report naming ALL offenders', async () => {
    const result = await runServer({
      NODE_ENV: 'test',
      PORT: 'not-a-number',
      DATABASE_URL: undefined, // missing offender
      HEALTH_PROBE_TIMEOUT_MS: undefined,
      GRACEFUL_SHUTDOWN_TIMEOUT_MS: undefined,
    });

    expect(result.code).not.toBeNull();
    expect(result.code).not.toBe(0);
    expect(result.elapsedMs).toBeLessThan(10_000);

    // Exactly ONE aggregated report — not first-error-only.
    const reportMarker = 'Environment validation failed';
    const reportCount = result.output.split(reportMarker).length - 1;
    expect(reportCount).toBe(1);

    // Every offender named in that single report.
    expect(result.output).toContain('DATABASE_URL');
    expect(result.output).toContain('PORT');
  });
});
