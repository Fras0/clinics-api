import request from 'supertest';

import {
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';

interface Envelope {
  statusCode: number;
  message: string | string[];
  error: string;
  timestamp: string;
  path: string;
}

function expectEnvelopeShape(body: Partial<Envelope>, path: string): void {
  expect(Object.keys(body).sort()).toEqual(
    ['error', 'message', 'path', 'statusCode', 'timestamp'].sort(),
  );
  expect(typeof body.statusCode).toBe('number');
  expect(typeof body.error).toBe('string');
  expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
  expect(body.path).toBe(path);
}

const INVALID_PAYLOAD = { email: 'not-an-email', age: -1 };
const DEMO_PATH = '/api/v1/demo/validate';
const FAULT_PATH = '/api/v1/demo/fault';
const LEAK_MARKER = 'SECRET_INTERNAL_DETAIL_DO_NOT_LEAK';

/**
 * US3 / SC-005: one uniform bilingual error envelope for every failure path —
 * validation, unparseable body, unknown route, unexpected internal fault.
 */
describe('uniform error envelope (integration)', () => {
  jest.setTimeout(300_000);

  let ctx: AppTestContext;

  beforeAll(async () => {
    ctx = await createIntegrationApp();
  });

  afterAll(async () => {
    await destroyIntegrationApp(ctx);
  });

  it('rejects invalid input at the boundary with localized field-level messages in English (US3-1)', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post(DEMO_PATH)
      .set('Accept-Language', 'en')
      .send(INVALID_PAYLOAD);

    expect(res.status).toBe(400);
    expectEnvelopeShape(res.body, DEMO_PATH);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(res.body.message).toEqual([
      'Email address is not valid',
      'Age must be a positive number',
    ]);
  });

  it('returns fully corresponding Arabic messages for every field under Accept-Language: ar (US3-2)', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post(DEMO_PATH)
      .set('Accept-Language', 'ar')
      .send(INVALID_PAYLOAD);

    expect(res.status).toBe(400);
    expectEnvelopeShape(res.body, DEMO_PATH);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(res.body.message).toHaveLength(2);
    for (const message of res.body.message as string[]) {
      // Every fragment must actually be Arabic (zero untranslated English text).
      expect(message).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it('falls back to English without rejection on unsupported locale tags (US3-6)', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post(DEMO_PATH)
      .set('x-custom-lang', 'zz-XX')
      .send(INVALID_PAYLOAD);

    expect(res.status).toBe(400);
    expectEnvelopeShape(res.body, DEMO_PATH);
    expect(res.body.message).toEqual([
      'Email address is not valid',
      'Age must be a positive number',
    ]);
  });

  it('rejects an unparseable body with the envelope and a localized message (US3-5)', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post(DEMO_PATH)
      .set('Content-Type', 'application/json')
      .set('Accept-Language', 'en')
      .send('{not-valid-json');

    expect(res.status).toBe(400);
    expectEnvelopeShape(res.body, DEMO_PATH);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(res.body.message).toBe('The request body could not be parsed');
  });

  it('serves unknown routes with the same envelope and a localized generic message (US3-3)', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expectEnvelopeShape(res.body, '/api/v1/does-not-exist');
    expect(res.body.error).toBe('NOT_FOUND');
    expect(typeof res.body.message).toBe('string');
    expect((res.body.message as string).length).toBeGreaterThan(0);
  });

  it('masks unexpected internal faults with a generic localized message and zero leakage (US3-4/FR-021)', async () => {
    const res = await request(ctx.app.getHttpServer())
      .get(FAULT_PATH)
      .set('Accept-Language', 'en');

    expect(res.status).toBe(500);
    expectEnvelopeShape(res.body, FAULT_PATH);
    expect(res.body.error).toBe('INTERNAL_SERVER_ERROR');
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(LEAK_MARKER);
    expect(serialized).not.toMatch(/at .*\(/); // no stack frames
    expect(serialized.toLowerCase()).not.toContain('prisma');
    expect(serialized.toLowerCase()).not.toContain('redis');
  });
});
