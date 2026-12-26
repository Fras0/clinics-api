import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { join } from 'node:path';

import {
  startInfrastructure,
  stopInfrastructure,
  type InfrastructureHandles,
} from '../setup/containers';
import { applyMigrations } from '../setup/migrations';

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

interface RunningServer {
  port: number;
  output(): string;
  stop(): Promise<void>;
}

/**
 * Boots `dist/main.js` as a REAL child process and resolves once the HTTP
 * listener accepts TCP connections. The caller owns the returned handle and
 * MUST stop() it.
 */
function runServerUntilListening(
  envOverrides: Record<string, string>,
  timeoutMs = 20_000,
): Promise<RunningServer> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const [key, value] of Object.entries(envOverrides)) {
      env[key] = value;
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

    const fail = (error: Error): void => {
      child.removeAllListeners();
      child.kill('SIGKILL');
      reject(new Error(`${error.message}\n--- server output ---\n${output}`));
    };

    const port = Number(envOverrides['PORT']);
    const startedAt = Date.now();
    const poll = async (): Promise<void> => {
      while (Date.now() - startedAt < timeoutMs) {
        if (child.exitCode !== null) {
          fail(new Error(`server exited early with code ${child.exitCode}`));
          return;
        }
        if (await isPortOpen('127.0.0.1', port)) {
          resolve({
            port,
            output: (): string => output,
            stop: async () => {
              child.removeAllListeners();
              child.kill('SIGTERM');
              await new Promise<void>((resolveClose) => child.once('close', resolveClose));
            },
          });
          return;
        }
        await new Promise((resolveWait) => setTimeout(resolveWait, 200));
      }
      fail(new Error(`server did not listen on ${port} within ${timeoutMs} ms`));
    };
    void poll();
  });
}

function isPortOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function get(
  port: number,
  path: string,
  headers?: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body };
}

const BOOT_ENV: Readonly<Record<string, string>> = {
  AUTH_JWT_SECRET: 'e2e-test-access-secret-0123456789abcdef',
  AUTH_JWT_RENEWAL_SECRET: 'e2e-test-renewal-secret-0123456789abcdef',
};

function storageEnv(infra: InfrastructureHandles): Record<string, string> {
  const endpoint = infra.rustfs.getEndpoint();
  return {
    STORAGE_ENDPOINT: endpoint,
    STORAGE_PUBLIC_ENDPOINT: endpoint,
    STORAGE_BUCKET: infra.rustfs.getBucket(),
    STORAGE_REGION: 'us-east-1',
    STORAGE_FORCE_PATH_STYLE: 'true',
    STORAGE_ACCESS_KEY: infra.rustfs.getAccessKey(),
    STORAGE_SECRET_KEY: infra.rustfs.getSecretKey(),
  };
}

describe.each([
  {
    label: 'production',
    nodeEnv: 'production',
    expectProbeMounted: false,
  },
  {
    label: 'non-production',
    nodeEnv: 'test',
    expectProbeMounted: true,
  },
])('demo RBAC probe surface mounting by NODE_ENV ($label)', ({ nodeEnv, expectProbeMounted }) => {
  jest.setTimeout(120_000);

  let infra: InfrastructureHandles;
  let port: number;

  beforeAll(async () => {
    infra = await startInfrastructure();
    const migration = await applyMigrations(infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
    port = 3550 + Math.floor(Math.random() * 100);
    while (await isPortOpen('127.0.0.1', port)) {
      port += 1;
    }
  });

  afterAll(async () => {
    await stopInfrastructure(infra);
  });

  it('boots with real stores and answers according to the mounting contract', async () => {
    const server = await runServerUntilListening({
      ...BOOT_ENV,
      ...storageEnv(infra),
      NODE_ENV: nodeEnv,
      PORT: String(port),
      DATABASE_URL: infra.postgres.getConnectionUri(),
      REDIS_URL: infra.redis.getConnectionUrl(),
      ...(nodeEnv === 'production' ? { REDIS_PASSWORD: 'e2e-redis-password' } : {}),
    });
    try {
      expect(server.output()).toContain('Nest application successfully started');

      if (expectProbeMounted) {
        // Mounted AND behind the globally registered JwtAuthGuard:
        const anonymous = await get(server.port, '/api/v1/demo/admin-only');
        expect(anonymous.status).toBe(401);
        expect(anonymous.body['error']).toBe('AUTHENTICATION_ERROR');
      } else {
        // NOT mounted in production — the capability surface does not exist.
        const anonymous = await get(server.port, '/api/v1/demo/admin-only');
        expect(anonymous.status).toBe(404);
        expect(anonymous.body['error']).toBe('NOT_FOUND');

        // Global guards remain registered even though the demo route is gone.
        const me = await get(server.port, '/api/v1/auth/me');
        expect(me.status).toBe(401);
        expect(me.body['error']).toBe('AUTHENTICATION_ERROR');
      }
    } finally {
      await server.stop();
    }
  });

  (nodeEnv === 'production' ? it : it.skip)(
    'refuses a production boot that still sends rustfsadmin before Nest starts',
    async () => {
      const result = await runServer({
        ...BOOT_ENV,
        NODE_ENV: 'production',
        PORT: String(port),
        DATABASE_URL: infra.postgres.getConnectionUri(),
        REDIS_URL: infra.redis.getConnectionUrl(),
        REDIS_PASSWORD: 'e2e-redis-password',
        STORAGE_ENDPOINT: infra.rustfs.getEndpoint(),
        STORAGE_ACCESS_KEY: 'rustfsadmin',
        STORAGE_SECRET_KEY: 'rustfsadmin',
      });
      expect(result.code).not.toBe(0);
      expect(result.output).toContain('STORAGE_ACCESS_KEY');
      expect(result.output).not.toContain('Nest application successfully started');
    },
  );
});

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
