import { createServer } from 'node:net';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import Dockerode from 'dockerode';
import Redis from 'ioredis';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';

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

export interface StartedRustfsInfra {
  getEndpoint(): string;
  getAccessKey(): string;
  getSecretKey(): string;
  getBucket(): string;
  stop(): Promise<void>;
}

export interface InfrastructureHandles {
  postgres: StartedPostgreSqlContainer;
  redis: StartedRedisInfra;
  rustfs: StartedRustfsInfra;
}

const RUSTFS_IMAGE = 'rustfs/rustfs:1.0.5';
const RUSTFS_ACCESS_KEY = 'clinics-test-access-key';
const RUSTFS_SECRET_KEY = 'clinics-test-secret-key';
const RUSTFS_BUCKET = 'clinics';

/**
 * Real RustFS 1.0.5. Credentials are deliberately not `rustfsadmin` so the same
 * container can serve NODE_ENV=test and a production boot.
 */
class RustfsTestContainer implements StartedRustfsInfra {
  private constructor(private readonly container: StartedTestContainer) {}

  static async start(): Promise<RustfsTestContainer> {
    const container = await new GenericContainer(RUSTFS_IMAGE)
      .withEnvironment({
        RUSTFS_ACCESS_KEY,
        RUSTFS_SECRET_KEY,
        RUSTFS_ADDRESS: ':9000',
        RUSTFS_CONSOLE_ADDRESS: ':9001',
        RUSTFS_VOLUMES: '/data',
      })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp('/health', 9000).forStatusCode(200))
      .withStartupTimeout(180_000)
      .start();
    return new RustfsTestContainer(container);
  }

  getEndpoint(): string {
    return `http://${this.container.getHost()}:${this.container.getMappedPort(9000)}`;
  }

  getAccessKey(): string {
    return RUSTFS_ACCESS_KEY;
  }

  getSecretKey(): string {
    return RUSTFS_SECRET_KEY;
  }

  getBucket(): string {
    return RUSTFS_BUCKET;
  }

  async stop(): Promise<void> {
    try {
      await this.container.stop();
    } catch {
      // Already stopped by a suite that proves storage outages.
    }
  }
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
  const [postgres, redis, rustfs] = await Promise.all([
    new PostgreSqlContainer('postgres:16').start(),
    PinnedPortRedisContainer.start(),
    RustfsTestContainer.start(),
  ]);
  return { postgres, redis, rustfs };
}

export async function stopInfrastructure(handles: InfrastructureHandles): Promise<void> {
  await Promise.allSettled([handles.redis.stop(), handles.postgres.stop(), handles.rustfs.stop()]);
}
