import { forwardRef, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { UsersModule } from '../users/users.module';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { RevocationRegistryService } from './revocation-registry.service';
import { SessionRegistryService } from './session-registry.service';
import { TokenService } from './token.service';

@Module({
  imports: [JwtModule.register({}), forwardRef(() => UsersModule)],
  providers: [
    TokenService,
    SessionRegistryService,
    RevocationRegistryService,
    PasswordResetService,
    AuthService,
    AuthController,
  ],
  exports: [
    TokenService,
    SessionRegistryService,
    RevocationRegistryService,
    PasswordResetService,
    AuthService,
  ],
  controllers: [AuthController],
})
export class AuthModule {}
