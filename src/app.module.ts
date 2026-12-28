import { Module, RequestMethod, Scope, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { HeaderResolver, I18nJsonLoader, I18nModule, I18nService } from 'nestjs-i18n';
import { join } from 'node:path';

import { LoggingModule } from './common/logging/logging.module';
import { RequestLogInterceptor } from './common/logging/request-log.interceptor';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { RateLimitMiddleware } from './common/rate-limit/rate-limit.middleware';
import { RateLimitService } from './common/rate-limit/rate-limit.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { I18nValidationPipe } from './common/pipes/i18n-validation.pipe';
import { ConfigurationModule } from './config/configuration.module';
import { parseEnvironment } from './config/env.validation';
import { ClinicalAuditModule } from './common/audit/clinical-audit.module';
import { ClinicalAuditInterceptor } from './common/audit/clinical-audit.interceptor';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { DashboardsModule } from './modules/dashboards/dashboards.module';
import { ClinicsModule } from './modules/clinics/clinics.module';
import { DemoModule } from './modules/demo/demo.module';
import { DiagnosticDiagramsModule } from './modules/diagnostic-diagrams/diagnostic-diagrams.module';
import { DoctorsModule } from './modules/doctors/doctors.module';
import { FollowUpsModule } from './modules/follow-ups/follow-ups.module';
import { HealthModule } from './modules/health/health.module';
import { MedicalRecordsModule } from './modules/medical-records/medical-records.module';
import { PrescriptionsModule } from './modules/prescriptions/prescriptions.module';
import { RadiologyModule } from './modules/radiology/radiology.module';
import { StorageModule } from './modules/storage/storage.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { RedisModule } from './modules/redis/redis.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { TherapyCategoriesModule } from './modules/therapy-categories/therapy-categories.module';
import { TreatmentPackagesModule } from './modules/treatment-packages/treatment-packages.module';
import { UsersModule } from './modules/users/users.module';

/**
 * Root module wiring configuration, i18n catalogs, connection infrastructure,
 * and the global error contract (envelope + localized validation).
 *
 * Import order is significant for graceful-shutdown ordering: Nest destroys
 * modules in reverse initialization order, so `RedisModule` before
 * `PrismaModule` yields teardown sequence: drain HTTP → Prisma $disconnect →
 * redis.quit() (R-009).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Aggregate validation (FR-001): throws EnvironmentValidationError naming
      // every offending setting when the environment is invalid.
      validate: (env) => parseEnvironment(env),
    }),
    I18nModule.forRoot({
      fallbackLanguage: 'en',
      loader: I18nJsonLoader,
      loaderOptions: {
        path: join(__dirname, 'i18n'),
        watch: process.env['NODE_ENV'] !== 'production',
      },
      // Per-request language resolution (FR-018): x-custom-lang first, then
      // Accept-Language; fallbackLanguage 'en' covers everything else.
      resolvers: [{ use: HeaderResolver, options: ['x-custom-lang', 'accept-language'] }],
      logging: false,
    }),
    ConfigurationModule,
    LoggingModule,
    ScheduleModule.forRoot(),
    RedisModule,
    PrismaModule,
    TenantsModule,
    TherapyCategoriesModule,
    TreatmentPackagesModule,
    DoctorsModule,
    UsersModule,
    AuthModule,
    ClinicsModule,
    SchedulingModule,
    ClinicalAuditModule,
    MedicalRecordsModule,
    PrescriptionsModule,
    FollowUpsModule,
    StorageModule,
    RadiologyModule,
    DiagnosticDiagramsModule,
    AppointmentsModule,
    DashboardsModule,
    AuditModule,
    HealthModule,
    // Demo validating routes exist only outside production (T029).
    ...(process.env['NODE_ENV'] === 'production' ? [] : [DemoModule]),
  ],
  providers: [
    {
      provide: APP_PIPE,
      useFactory: (i18n: I18nService) => new I18nValidationPipe(i18n),
      inject: [I18nService],
    },
    {
      provide: APP_FILTER,
      useFactory: (i18n: I18nService) => new HttpExceptionFilter(i18n),
      inject: [I18nService],
    },
    {
      // Secure-by-default: every route requires a valid Bearer access
      // credential unless the route/controller is marked @Public(). Also
      // consults the revocation registry for each credential's jti.
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      // Authorization runs strictly AFTER authentication (registration order
      // is documented enforcement order, research D4): a revoked credential
      // answers 401 even when a role mismatch would also apply.
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      scope: Scope.REQUEST,
      inject: [ClinicalAuditInterceptor],
      useFactory: (interceptor: ClinicalAuditInterceptor) => interceptor,
    },
    RateLimitService,
    RateLimitMiddleware,
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestLogInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RateLimitMiddleware).forRoutes({ path: '*path', method: RequestMethod.ALL });
  }
}
