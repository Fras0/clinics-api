import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { Public } from '../../common/decorators/public.decorator';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RenewDto } from './dto/renew.dto';

/**
 * Auth HTTP surface (contracts/auth-http-api.md). register/login/renew are
 * public (the renewal request is authenticated by the renewal credential
 * itself); /auth/me is protected by the global JwtAuthGuard by default.
 */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @ApiOperation({
    summary: 'Register a patient account',
    description: 'Public. No session credential is required.',
  })
  async register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('login')
  @ApiOperation({
    summary: 'Sign in with email and password',
    description: 'Public. No session credential is required.',
  })
  async login(@Body() dto: LoginDto) {
    return this.auth.login(dto.email, dto.password);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('renew')
  @ApiOperation({
    summary: 'Renew a session with a renewal credential',
    description: 'Public. Authenticated by the renewal credential itself.',
  })
  async renew(@Body() dto: RenewDto) {
    return this.auth.renew(dto.renewalToken);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Read the current session',
    description: 'Requires a valid session credential.',
  })
  async me(@CurrentAuth() auth: AuthContext) {
    return this.auth.me(auth.userId, auth.sessionId);
  }

  /**
   * US3: protected by default (NO @Public) — a second sign-out with the now
   * revoked credential is rejected by the guard's revocation check with the
   * standard uniform 401 before reaching this handler.
   */
  @HttpCode(HttpStatus.OK)
  @Post('signout')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Sign out of the current session',
    description: 'Requires a valid session credential.',
  })
  async signOut(@CurrentAuth() auth: AuthContext): Promise<{ signedOut: true }> {
    return this.auth.signOut(auth);
  }
}
