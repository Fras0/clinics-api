import { createServer } from 'node:net';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import Dockerode from 'dockerode';
import Redis from 'ioredis';

const REDIS_IMAGE = 'redis:7';
const REDIS_INTERNAL_PORT = 6379;
const PORT_ALLOCATION_ATTEMPTS = 5;
const READINESS_TIMEOUT_MS = 30_000;

/**
 * Structural surface every suite may rely on for the Redis container.
 * Satisfied both by testcontainers' `StartedRedisContainer` and by the
 * pinned-port implementation below.
 */
export interface StartedRedisInfra {
  getConnectionUrl(): string;
  getId(): string;
  stop(): Promise<void>;
}

export interface InfrastructureHandles {
  postgres: StartedPostgreSqlContainer;
  redis: StartedRedisInfra;
}

async function findFreeTcpPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => (port > 0 ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

/**
 * Real Redis 7 in a container whose HOST port binding is PINNED at creation
 * (explicit HostConfig.PortBindings). Docker preserves explicit bindings
 * across stop/start, so the connection URL stays valid — mirroring production,
 * where docker-compose binds a fixed port and clients transparently reconnect
 * after a Redis restart (US1 fail-closed drill, FR-006). Testcontainers'
 * dynamic mappings are REASSIGNED on restart, which would permanently strand
 * any long-lived client, so they cannot exercise recovery.
 */
class PinnedPortRedisContainer implements StartedRedisInfra {
  private constructor(
    private readonly handle: Dockerode.Container,
    private readonly hostPort: number,
  ) {}

  static async start(): Promise<PinnedPortRedisContainer> {
    const docker = new Dockerode();
    let lastError: unknown = new Error('unreachable');
    for (let attempt = 0; attempt < PORT_ALLOCATION_ATTEMPTS; attempt++) {
      const hostPort = await findFreeTcpPort();
      try {
        const handle = await docker.createContainer({
          Image: REDIS_IMAGE,
          ExposedPorts: { [`${REDIS_INTERNAL_PORT}/tcp`]: {} },
          HostConfig: {
            PortBindings: {
              [`${REDIS_INTERNAL_PORT}/tcp`]: [{ HostIp: '', HostPort: String(hostPort) }],
            },
          },
        });
        const instance = new PinnedPortRedisContainer(handle, hostPort);
        await instance.handle.start();
        await instance.waitUntilReady();
        return instance;
      } catch (error) {
        lastError = error; // Host port lost the allocation race — try another.
      }
    }
    throw new Error(
      `could not start pinned-port Redis after ${PORT_ALLOCATION_ATTEMPTS} attempts: ${String(lastError)}`,
    );
  }

  getConnectionUrl(): string {
    return `redis://127.0.0.1:${this.hostPort}`;
  }

  getId(): string {
    return this.handle.id;
  }

  /** Idempotent: unpause if needed, then stop AND remove (raw-Dockerode containers have no Ryuk reaper). */
  async stop(): Promise<void> {
    try {
      // Paused containers block stop/remove and strand suites (concurrency 503 drills).
      await this.handle.unpause();
    } catch {
      // Not paused.
    }
    try {
      await this.handle.stop({ t: 2 });
    } catch {
      // Already stopped.
    }
    try {
      await this.handle.remove({ force: true });
    } catch {
      // Already removed.
    }
  }

  private async waitUntilReady(): Promise<void> {
    const url = this.getConnectionUrl();
    const deadline = Date.now() + READINESS_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const client = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 1_000,
        retryStrategy: () => null,
      });
      try {
        await client.connect();
        await client.ping();
        client.disconnect();
        return;
      } catch {
        client.disconnect();
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    throw new Error(`Redis not ready within ${READINESS_TIMEOUT_MS} ms`);
  }
}

export async function startInfrastructure(): Promise<InfrastructureHandles> {
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:16').start(),
    PinnedPortRedisContainer.start(),
  ]);
  return { postgres, redis };
}

export async function stopInfrastructure(handles: InfrastructureHandles): Promise<void> {
  await Promise.allSettled([handles.redis.stop(), handles.postgres.stop()]);
}
