import { Module } from '@nestjs/common';

import { PasswordHashService } from './password-hash.service';
import { UsersService } from './users.service';

@Module({
  providers: [PasswordHashService, UsersService],
  exports: [PasswordHashService, UsersService],
})
export class UsersModule {}
