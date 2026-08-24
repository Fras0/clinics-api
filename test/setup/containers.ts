import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';

/**
 * Testcontainers lifecycle helpers (constitution IV): disposable real PostgreSQL 16
 * and Redis 7 per suite — engine mocks are prohibited.
 */
export interface InfrastructureHandles {
  postgres: StartedPostgreSqlContainer;
  redis: StartedRedisContainer;
}

export async function startInfrastructure(): Promise<InfrastructureHandles> {
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:16').start(),
    new RedisContainer('redis:7').start(),
  ]);
  return { postgres, redis };
}

export async function stopInfrastructure(handles: InfrastructureHandles): Promise<void> {
  await Promise.allSettled([
    handles.redis.stop(),
    handles.postgres.stop(),
  ]);
}
