import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { UsersModule } from '../users/users.module';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RevocationRegistryService } from './revocation-registry.service';
import { SessionRegistryService } from './session-registry.service';
import { TokenService } from './token.service';

/**
 * Auth feature module (003/004). TokenService is exported because the globally
 * registered JwtAuthGuard depends on it; SessionRegistryService is exported as
 * the shared lineage primitive; RevocationRegistryService is exported for the
 * same reason — the global guard consults it on every protected request.
 */
@Module({
  imports: [JwtModule.register({}), UsersModule],
  providers: [
    TokenService,
    SessionRegistryService,
    RevocationRegistryService,
    AuthService,
    AuthController,
  ],
  exports: [TokenService, SessionRegistryService, RevocationRegistryService, AuthService],
  controllers: [AuthController],
})
export class AuthModule {}
