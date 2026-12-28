import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { I18nService } from 'nestjs-i18n';

import { requestIdMiddleware } from './common/logging/request-id.middleware';
import { DocsUnavailableError } from './common/rate-limit/errors';
import { classifyRequest } from './common/rate-limit/rate-limit.classify';
import { RateLimitMiddleware } from './common/rate-limit/rate-limit.middleware';
import { resolveRequestLocale } from './common/locale';
import type { ApplicationConfiguration } from './config/configuration';
import { ErrorEnvelopeDto } from './openapi/error-envelope.dto';

/**
 * Shared HTTP bootstrap for `main.ts` and integration tests: optional trusted
 * proxy, versioned business prefix, then the unversioned catalog mount or the
 * catalog-off handler.
 */
export function configureHttpApp(
  app: INestApplication,
  config: Pick<ApplicationConfiguration, 'trustProxy' | 'apiDocsEnabled'> & {
    readonly corsOrigins?: readonly string[];
  },
): void {
  if (config.trustProxy) {
    (app as NestExpressApplication).set('trust proxy', 1);
  }
  const allowedOrigins = new Set(config.corsOrigins ?? []);
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin) {
        callback(null, false);
        return;
      }
      callback(null, allowedOrigins.has(origin));
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Accept-Language',
      'x-custom-lang',
      'X-Tenant-Slug',
      'X-Request-Id',
    ],
    exposedHeaders: ['X-Request-Id'],
  });
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/live', 'health/ready'] });
  mountRequestId(app);
  mountCatalogRateLimit(app);

  if (config.apiDocsEnabled) {
    mountCatalog(app);
    return;
  }
  mountCatalogOffHandler(app);
}

function mountRequestId(app: INestApplication): void {
  const expressApp = (app as NestExpressApplication).getHttpAdapter().getInstance() as {
    use: (handler: typeof requestIdMiddleware) => void;
  };
  expressApp.use(requestIdMiddleware);
}

function mountCatalog(app: INestApplication): void {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Clinics API')
      .setDescription(
        'Interactive catalog of every live clinic operation. Error messages follow Accept-Language or x-custom-lang (English by default, Arabic when requested). The catalog never grants access.',
      )
      .setVersion('1')
      .addBearerAuth()
      .addGlobalParameters(
        {
          name: 'Accept-Language',
          in: 'header',
          required: false,
          description: 'Preferred language for live error messages. Defaults to English.',
        },
        {
          name: 'x-custom-lang',
          in: 'header',
          required: false,
          description: 'Overrides Accept-Language when set to en or ar.',
        },
        {
          name: 'X-Tenant-Slug',
          in: 'header',
          required: false,
          description: 'Practice tenant slug for public authentication endpoints (login/register).',
        },
      )
      .build(),
    { extraModels: [ErrorEnvelopeDto] },
  );
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });
}

function mountCatalogRateLimit(app: INestApplication): void {
  const middleware = app.get(RateLimitMiddleware);
  const expressApp = (app as NestExpressApplication).getHttpAdapter().getInstance() as {
    use: (handler: (req: Request, res: Response, next: NextFunction) => void) => void;
  };
  expressApp.use((req: Request, res: Response, next: NextFunction) => {
    if (classifyRequest(req.method, req.originalUrl ?? req.url ?? '/') !== 'catalog') {
      next();
      return;
    }
    void middleware.use(req, res, next);
  });
}

function isCatalogPath(path: string): boolean {
  return (
    path === '/api/docs' ||
    path === '/api/docs-json' ||
    path === '/api/docs-yaml' ||
    path.startsWith('/api/docs/')
  );
}

function mountCatalogOffHandler(app: INestApplication): void {
  const i18n = app.get<I18nService>(I18nService);
  const expressApp = (app as NestExpressApplication).getHttpAdapter().getInstance() as {
    use: (handler: (req: Request, res: Response, next: NextFunction) => void) => void;
  };
  expressApp.use((req: Request, res: Response, next: NextFunction) => {
    const path = (req.path || req.url.split('?')[0] || '/').replace(/\/+$/, '') || '/';
    if (!isCatalogPath(path)) {
      next();
      return;
    }
    const error = new DocsUnavailableError();
    const lang = resolveRequestLocale(req);
    const key = `errors.${error.i18nKey}`;
    const translated = i18n.translate(key, { lang }) as string | Promise<string>;
    void Promise.resolve(translated).then((message) => {
      res.status(error.httpStatus).json({
        statusCode: error.httpStatus,
        message:
          typeof message === 'string' && message.length > 0 && message !== key
            ? message
            : 'API documentation is not available.',
        error: error.errorCategory,
        timestamp: new Date().toISOString(),
        path: req.originalUrl ?? path,
      });
    });
  });
}
