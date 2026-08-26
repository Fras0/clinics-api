import type { Config } from 'jest';

const common = {
  preset: 'ts-jest',
  testEnvironment: 'node',
} as const;

export default {
  // ioredis reconnect timers can survive Nest teardown after fail-closed Redis stops.
  forceExit: true,
  projects: [
    {
      ...common,
      displayName: 'unit',
      roots: ['<rootDir>/src', '<rootDir>/test/unit'],
      testMatch: ['**/?(*.)+(spec|test).ts'],
      testTimeout: 15000,
    },
    {
      ...common,
      displayName: 'integration',
      roots: ['<rootDir>/test/integration'],
      testMatch: ['**/?(*.)+(spec|test).ts'],
      testTimeout: 300000,
    },
    {
      ...common,
      displayName: 'e2e',
      roots: ['<rootDir>/test/e2e'],
      testMatch: ['**/?(*.)+(spec|test).ts'],
      testTimeout: 60000,
    },
  ],
} satisfies Config;
