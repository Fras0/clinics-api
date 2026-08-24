import { Global, Module, type Provider } from '@nestjs/common';

import { APP_CONFIG, loadConfiguration } from './configuration';

const appConfigProvider: Provider = {
  provide: APP_CONFIG,
  useFactory: () => {
    // Re-parses the process environment; main.ts has already produced one
    // aggregate report for invalid environments before Nest boots (FR-001).
    return loadConfiguration();
  },
};

/**
 * Provides the validated, immutable application configuration snapshot
 * globally so infrastructure and feature modules can inject it.
 */
@Global()
@Module({
  providers: [appConfigProvider],
  exports: [appConfigProvider],
})
export class ConfigurationModule {}
