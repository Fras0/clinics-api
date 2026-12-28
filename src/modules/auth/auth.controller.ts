import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { Public } from '../../common/decorators/public.decorator';
import { AuthService } from './auth.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RenewDto } from './dto/renew.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateMeDto } from './dto/update-me.dto';
import { PasswordResetService } from './password-reset.service';

/**
 * Auth HTTP surface (contracts/auth-http-api.md). register/login/renew are
 * public (the renewal request is authenticated by the renewal credential
 * itself); /auth/me is protected by the global JwtAuthGuard by default.
 */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Public()
  @Post('register')
  @ApiOperation({
    summary: 'Register a patient account',
    description: 'Public. No session credential is required.',
  })
  async register(
    @Body() dto: RegisterDto,
    @Headers('x-tenant-slug') headerTenantSlug?: string,
  ) {
    return this.auth.register(dto, headerTenantSlug);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('login')
  @ApiOperation({
    summary: 'Sign in with email and password',
    description: 'Public. No session credential is required.',
  })
  async login(
    @Body() dto: LoginDto,
    @Headers('x-tenant-slug') headerTenantSlug?: string,
  ) {
    return this.auth.login(dto.email, dto.password, dto.tenantSlug ?? headerTenantSlug);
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
    summary: 'Read the current enriched session profile',
    description: 'Requires a valid session credential.',
  })
  async me(@CurrentAuth() auth: AuthContext) {
    return this.auth.me(auth.userId, auth.sessionId);
  }

  @Patch('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update personal profile details for the authenticated user',
    description: 'Allows non-privileged personal fields only; rejects role/status/tenantId.',
  })
  async updateMe(@CurrentAuth() auth: AuthContext, @Body() dto: UpdateMeDto) {
    return this.auth.updateMe(auth, dto);
  }

  @Patch('password')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change password for the authenticated user and revoke all active sessions',
  })
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: ChangePasswordDto,
  ): Promise<{ passwordChanged: true }> {
    return this.auth.changePassword(auth, dto);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  @ApiOperation({
    summary: 'Complete password recovery with an admin-issued single-use reset token',
    description: 'Public. Protected by the credential rate-limit bucket.',
  })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<{ passwordReset: true }> {
    return this.passwordReset.resetPassword(dto.resetToken, dto.newPassword);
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

  @HttpCode(HttpStatus.OK)
  @Post('logout')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Log out of the current session (alias of signout)',
    description: 'Requires a valid session credential.',
  })
  async logout(@CurrentAuth() auth: AuthContext): Promise<{ signedOut: true }> {
    return this.auth.signOut(auth);
  }
}
