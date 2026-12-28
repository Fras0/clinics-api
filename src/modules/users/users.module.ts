import { forwardRef, Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { PasswordHashService } from './password-hash.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [forwardRef(() => AuthModule)],
  controllers: [UsersController],
  providers: [PasswordHashService, UsersService],
  exports: [PasswordHashService, UsersService],
})
export class UsersModule {}
