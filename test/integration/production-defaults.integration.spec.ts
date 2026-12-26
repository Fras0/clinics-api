import request from 'supertest';

import {
  bootAppAgainst,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

describe('production defaults (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
  });

  afterAll(async () => {
    await destroyIntegrationApp(appRef);
  });

  it('returns docs.unavailable when the catalog is off', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const disabled = await bootAppAgainst(appRef.infra, { API_DOCS_ENABLED: 'false' });
    try {
      const response = await request(disabled.getHttpServer()).get('/api/docs').expect(404);
      expect(response.body.error).toBe('NOT_FOUND');
      expect(response.body.message).toBe('API documentation is not available.');
    } finally {
      await disabled.close();
    }
  });

  it('adds Helmet security headers to responses', async () => {
    if (appRef === undefined) {
      throw new Error('integration app failed to start');
    }
    const response = await request(appRef.app.getHttpServer()).get('/health').expect(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBeDefined();
  });
});
