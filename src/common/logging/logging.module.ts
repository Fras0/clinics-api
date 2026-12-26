import { Global, Module } from '@nestjs/common';

import { JsonLogger } from './json-logger';

@Global()
@Module({
  providers: [
    {
      provide: JsonLogger,
      useFactory: () =>
        new JsonLogger({
          instanceId: process.env['INSTANCE_ID'],
          env: process.env['NODE_ENV'] ?? 'development',
        }),
    },
  ],
  exports: [JsonLogger],
})
export class LoggingModule {}
