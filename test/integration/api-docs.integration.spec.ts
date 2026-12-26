import { RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import request from 'supertest';

import {
  bootAppAgainst,
  createIntegrationApp,
  destroyIntegrationApp,
  type AppTestContext,
} from '../setup/nest-app';
import { applyMigrations } from '../setup/migrations';

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

interface OpenApiOperation {
  security?: Array<Record<string, unknown>>;
}

interface OpenApiDocument {
  paths?: Record<string, Record<string, OpenApiOperation>>;
  components?: { securitySchemes?: Record<string, unknown> };
}

function normalizeNestPath(controllerPath: string, methodPath: string): string {
  const joined = `/${controllerPath}/${methodPath}`.replace(/\/+/g, '/').replace(/\/$/, '');
  const withParams = (joined.length > 0 ? joined : '/').replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  if (withParams === '/health' || withParams === '/health/live' || withParams === '/health/ready') {
    return withParams;
  }
  return `/api/v1${withParams === '/' ? '' : withParams}`;
}

function collectNestOperations(app: INestApplication): Set<string> {
  const modules = app.get(ModulesContainer);
  const operations = new Set<string>();
  for (const nestModule of modules.values()) {
    for (const wrapper of nestModule.controllers.values()) {
      const instance = wrapper.instance as object | undefined;
      if (!instance) {
        continue;
      }
      const controllerPath = String(Reflect.getMetadata(PATH_METADATA, instance.constructor) ?? '');
      const prototype = Object.getPrototypeOf(instance) as object;
      for (const methodName of Object.getOwnPropertyNames(prototype)) {
        if (methodName === 'constructor') {
          continue;
        }
        const handler = (prototype as Record<string, unknown>)[methodName];
        if (typeof handler !== 'function') {
          continue;
        }
        const methodPath = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as
          | RequestMethod
          | undefined;
        if (methodPath === undefined || requestMethod === undefined) {
          continue;
        }
        const verb = RequestMethod[requestMethod]?.toLowerCase();
        if (!verb) {
          continue;
        }
        operations.add(`${verb.toUpperCase()} ${normalizeNestPath(controllerPath, methodPath)}`);
      }
    }
  }
  return operations;
}

function collectDocumentOperations(document: OpenApiDocument): Set<string> {
  const operations = new Set<string>();
  for (const [path, methods] of Object.entries(document.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      if (methods[method]) {
        operations.add(`${method.toUpperCase()} ${path}`);
      }
    }
  }
  return operations;
}

function operationAt(
  document: OpenApiDocument,
  method: string,
  path: string,
): OpenApiOperation | undefined {
  return document.paths?.[path]?.[method];
}

function hasBearer(operation: OpenApiOperation | undefined): boolean {
  return (operation?.security ?? []).some((entry) => Object.keys(entry).includes('bearer'));
}

describe('interactive API catalog (integration)', () => {
  jest.setTimeout(300_000);

  let appRef: AppTestContext | undefined;
  let app: INestApplication;

  beforeAll(async () => {
    appRef = await createIntegrationApp();
    app = appRef.app;
    const migration = await applyMigrations(appRef.infra.postgres.getConnectionUri());
    expect(migration.code).toBe(0);
  });

  afterAll(async () => {
    await destroyIntegrationApp(appRef);
  });

  it('serves the catalog UI and lists live operations with access rules', async () => {
    const ui = await request(app.getHttpServer()).get('/api/docs').expect(200);
    expect(String(ui.text)).toMatch(/swagger/i);

    const json = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    const document = json.body as OpenApiDocument;
    const operations = collectDocumentOperations(document);

    expect(operations.has('GET /health')).toBe(true);
    expect(operations.has('POST /api/v1/auth/register')).toBe(true);
    expect(operations.has('POST /api/v1/auth/login')).toBe(true);
    expect(operations.has('GET /api/v1/auth/me')).toBe(true);
    expect(operations.has('GET /api/v1/clinics')).toBe(true);
    expect(operations.has('GET /api/v1/doctors/{doctorId}/available-slots')).toBe(true);
    expect(operations.has('POST /api/v1/appointments')).toBe(true);
    expect(operations.has('POST /api/v1/medical-records')).toBe(true);
    expect(operations.has('GET /api/v1/prescriptions/{prescriptionId}')).toBe(true);
    expect(operations.has('GET /api/v1/follow-ups/{followUpId}')).toBe(true);
    expect(operations.has('POST /api/v1/storage/upload-permissions')).toBe(true);
    expect(operations.has('POST /api/v1/radiology-records')).toBe(true);
    expect(operations.has('POST /api/v1/diagnostic-diagrams')).toBe(true);
    expect(operations.has('GET /api/v1/dashboards/doctor/daily')).toBe(true);
    expect(operations.has('POST /api/v1/demo/validate')).toBe(true);

    expect(hasBearer(operationAt(document, 'get', '/api/v1/auth/me'))).toBe(true);
    expect(hasBearer(operationAt(document, 'post', '/api/v1/clinics'))).toBe(true);
    expect(hasBearer(operationAt(document, 'get', '/health'))).toBe(false);
    expect(hasBearer(operationAt(document, 'post', '/api/v1/auth/register'))).toBe(false);
    expect(hasBearer(operationAt(document, 'post', '/api/v1/auth/login'))).toBe(false);
    expect(hasBearer(operationAt(document, 'post', '/api/v1/auth/renew'))).toBe(false);

    expect([...operations].sort()).toEqual([...collectNestOperations(app)].sort());

    const serialized = JSON.stringify(document);
    expect(serialized).not.toContain(process.env['AUTH_JWT_SECRET']);
    expect(serialized).not.toContain(process.env['STORAGE_SECRET_KEY']);
    expect(serialized).not.toContain(process.env['DATABASE_URL']);
  });

  it('lets a reader try public and protected calls without granting access', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);

    const registered = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'catalog-patient@example.com',
        password: 'patient-pass-1',
        fullName: 'Catalog Patient',
        phone: '+201234567890',
      })
      .expect(201);
    const token = registered.body.tokens.accessToken as string;

    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(me.body.email).toBe('catalog-patient@example.com');

    await request(app.getHttpServer())
      .post('/api/v1/clinics')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Catalog Clinic' })
      .expect(403);
  });

  it('hides the catalog when API_DOCS_ENABLED is false and leaves health reachable', async () => {
    const disabled = await bootAppAgainst(appRef!.infra, { API_DOCS_ENABLED: 'false' });
    try {
      for (const path of ['/api/docs', '/api/docs-json', '/api/docs-yaml']) {
        const response = await request(disabled.getHttpServer()).get(path).expect(404);
        expect(response.body.error).toBe('NOT_FOUND');
        expect(response.body.message).toBe('API documentation is not available.');
      }
      await request(disabled.getHttpServer()).get('/health').expect(200);
    } finally {
      await disabled.close();
    }
  });
});
