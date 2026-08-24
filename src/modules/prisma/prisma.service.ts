import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';

/**
 * Connection-lifecycle wrapper around the Prisma client (contracts/internal-services.md).
 * - Connects during module initialization.
 * - Disconnects cleanly during graceful shutdown.
 * - NEVER executes DDL at runtime; migrations are applied exclusively via explicit
 *   CLI commands (FR-022).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(@Inject(APP_CONFIG) config: ApplicationConfiguration) {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('PostgreSQL connection established');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.log('PostgreSQL connections released');
  }

  /**
   * Multi-step writes execute inside an interactive transaction so partial failures
   * leave no half-applied state (FR-010, constitution II).
   */
  async runInTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.$transaction(work);
  }
}
