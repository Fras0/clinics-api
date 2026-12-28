import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import request from 'supertest';

import {
  DEFAULT_TENANT_SLUG,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

describe('optional OpenTelemetry export (integration)', () => {
  jest.setTimeout(300_000);

  it('serves health and a protected call when no collector is configured', async () => {
    const appRef = await createIntegrationApp();
    try {
      const health = await request(appRef.app.getHttpServer()).get('/health').expect(200);
      expect(health.headers['x-request-id']).toBeDefined();

      const registered = await request(appRef.app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          tenantSlug: DEFAULT_TENANT_SLUG,
          email: 'otel-off@example.com',
          password: 'otel-pass-1',
          fullName: 'Otel Off',
          phone: '+201234567895',
        })
        .expect(201);
      const me = await request(appRef.app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${registered.body.tokens.accessToken as string}`)
        .expect(200);
      expect(me.headers['x-request-id']).toBeDefined();
    } finally {
      await destroyIntegrationApp(appRef);
    }
  });

  it('exports a trace carrying the same request id when a collector endpoint is set', async () => {
    const received: string[] = [];
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      req.on('end', () => {
        received.push(Buffer.concat(chunks).toString('utf8'));
        res.statusCode = 200;
        res.end();
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;

    let appRef: AppTestContext | undefined;
    try {
      appRef = await createIntegrationApp({
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
      });
      const health = await request(appRef.app.getHttpServer())
        .get('/health')
        .set('X-Request-Id', 'otel-check-1')
        .expect(200);
      expect(health.headers['x-request-id']).toBe('otel-check-1');

      const registered = await request(appRef.app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          tenantSlug: DEFAULT_TENANT_SLUG,
          email: 'otel-on@example.com',
          password: 'otel-pass-1',
          fullName: 'Otel On',
          phone: '+201234567896',
        })
        .expect(201);
      await request(appRef.app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${registered.body.tokens.accessToken as string}`)
        .set('X-Request-Id', 'otel-check-1')
        .expect(200);

      const { flushOpenTelemetry } = await import('../../src/observability/otel');
      await flushOpenTelemetry();
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && !received.some((body) => body.includes('otel-check-1'))) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      expect(received.some((body) => body.includes('otel-check-1'))).toBe(true);
    } finally {
      await destroyIntegrationApp(appRef);
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
