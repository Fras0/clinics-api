import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { UsersModule } from '../users/users.module';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionRegistryService } from './session-registry.service';
import { TokenService } from './token.service';

/**
 * Auth feature module (003). TokenService is exported because the globally
 * registered JwtAuthGuard depends on it; SessionRegistryService is exported as
 * the shared lineage primitive for later features (e.g. 004 revocation).
 */
@Module({
  imports: [JwtModule.register({}), UsersModule],
  providers: [TokenService, SessionRegistryService, AuthService, AuthController],
  exports: [TokenService, SessionRegistryService, AuthService],
  controllers: [AuthController],
})
export class AuthModule {}
