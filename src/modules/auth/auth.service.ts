import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import type { PrismaClient, Role, TenantStatus } from '@prisma/client';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { TenantNotFoundError } from '../tenants/errors';
import { EmailTakenError } from '../users/errors';
import { PasswordHashService } from '../users/password-hash.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';

import { DUMMY_BCRYPT_HASH } from './auth.constants';
import { RegisterDto } from './dto/register.dto';
import { buildFullName, splitFullName } from '../users/name-sync';
import {
  AccountExistsError,
  CurrentPasswordInvalidError,
  InvalidAccessTokenError,
  InvalidCredentialsError,
  InvalidRenewalError,
  ProfileFieldForbiddenError,
  TokenInvalidError,
} from './errors';
import type { ChangePasswordDto } from './dto/change-password.dto';
import type { UpdateMeDto } from './dto/update-me.dto';
import { RevocationRegistryService } from './revocation-registry.service';
import { SessionRegistryService } from './session-registry.service';
import { TokenService, type VerifiedRenewalClaims } from './token.service';

export type AuthTokens = { accessToken: string; renewalToken: string };
export type PublicTenant = { id: string; slug: string; name: string };
export type PublicUser = {
  id: string;
  email: string;
  role: Role;
  mustChangePassword?: boolean;
};

function normalizeTenantSlug(raw?: string): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Auth use-case orchestration (contracts/internal-services.md). Single source
 * of the generic failure bodies; per-cause reasons are recorded ONLY in
 * structured server logs (FR-011), never in client responses.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersService,
    @Inject(PrismaService) private readonly db: PrismaClient,
    private readonly hasher: PasswordHashService,
    private readonly tokens: TokenService,
    private readonly registry: SessionRegistryService,
    private readonly revocations: RevocationRegistryService,
    @Inject(APP_CONFIG)
    private readonly config: Pick<
      ApplicationConfiguration,
      'authAccessTtlSeconds' | 'authRenewalTtlSeconds'
    >,
  ) {}

  /**
   * US1: self-service registration — PATIENT role is forced; provisioning and
   * policy checks stay inside the user domain. Duplicate emails surface as a
   * single generic conflict regardless of case.
   */
  async register(
    input: RegisterDto,
    headerTenantSlug?: string,
  ): Promise<{ user: PublicUser; tenant: PublicTenant; tokens: AuthTokens }> {
    const slug = normalizeTenantSlug(input.tenantSlug) ?? normalizeTenantSlug(headerTenantSlug);
    if (slug === undefined) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_ERROR',
        message: 'tenantSlug is required for patient registration',
      });
    }

    const tenant = await this.db.tenant.findUnique({
      where: { slug },
      select: { id: true, slug: true, name: true, status: true },
    });
    if (tenant === null || tenant.status !== 'ACTIVE') {
      throw new TenantNotFoundError(slug);
    }

    const account = await this.users
      .provisionAccount({
        tenantId: tenant.id,
        email: input.email,
        password: input.password,
        role: 'PATIENT',
        profile: { fullName: input.fullName, phone: input.phone },
      })
      .catch((error: unknown) => {
        if (error instanceof EmailTakenError) {
          throw new AccountExistsError();
        }
        throw error;
      });

    const { tokens, sessionId } = await this.issueSessionPair(
      account.id,
      account.role,
      tenant.id,
    );
    this.logger.log(`auth sign-in success userId=${account.id} sessionId=${sessionId}`);
    return {
      user: { id: account.id, email: account.email, role: account.role, mustChangePassword: false },
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
      tokens,
    };
  }

  /**
   * US2: credential sign-in. ALWAYS performs exactly one bcrypt comparison —
   * against the real hash when the account exists, against a constant dummy
   * hash otherwise — so response timing cannot reveal account existence
   * (FR-007). Every failure cause answers the identical generic error; only
   * structured server logs record which cause occurred (FR-011).
   */
  async login(
    email: string,
    password: string,
    rawTenantSlug?: string,
  ): Promise<{ user: PublicUser; tenant: PublicTenant | null; tokens: AuthTokens }> {
    const canonicalEmail = email.trim().toLowerCase();
    const slug = normalizeTenantSlug(rawTenantSlug);

    let tenantSummary: PublicTenant | null = null;
    let user: {
      id: string;
      email: string;
      passwordHash: string;
      role: Role;
      tenantId: string | null;
      status: 'ACTIVE' | 'SUSPENDED';
      mustChangePassword: boolean;
    } | null = null;

    if (slug === undefined) {
      user = await this.db.user.findFirst({
        where: { tenantId: null, email: canonicalEmail },
        select: {
          id: true,
          email: true,
          passwordHash: true,
          role: true,
          tenantId: true,
          status: true,
          mustChangePassword: true,
        },
      });
    } else {
      const tenant = await this.db.tenant.findUnique({
        where: { slug },
        select: { id: true, slug: true, name: true, status: true },
      });
      if (tenant === null || tenant.status !== 'ACTIVE') {
        await this.hasher.verify(password, DUMMY_BCRYPT_HASH);
        this.logger.warn(`auth sign-in failure userId=n/a reason=tenant_unavailable`);
        throw new InvalidCredentialsError();
      }
      tenantSummary = { id: tenant.id, slug: tenant.slug, name: tenant.name };
      user = await this.db.user.findUnique({
        where: { tenantId_email: { tenantId: tenant.id, email: canonicalEmail } },
        select: {
          id: true,
          email: true,
          passwordHash: true,
          role: true,
          tenantId: true,
          status: true,
          mustChangePassword: true,
        },
      });
    }

    const passwordMatches = await this.hasher.verify(
      password,
      user?.passwordHash ?? DUMMY_BCRYPT_HASH,
    );

    if (user === null || !passwordMatches || user.status !== 'ACTIVE') {
      const reason =
        user === null ? 'unknown_email' : !passwordMatches ? 'wrong_password' : 'account_suspended';
      this.logger.warn(`auth sign-in failure userId=${user?.id ?? 'n/a'} reason=${reason}`);
      throw new InvalidCredentialsError();
    }

    const { tokens, sessionId } = await this.issueSessionPair(user.id, user.role, user.tenantId);
    this.logger.log(`auth sign-in success userId=${user.id} sessionId=${sessionId}`);
    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
      tenant: tenantSummary,
      tokens,
    };
  }

  /**
   * Enriched identity resolution for GET /auth/me — returns tenant summary,
   * advisory mustChangePassword, unified personal profile, and assigned clinics.
   */
  async me(userIdFromClaims: string, sessionId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userIdFromClaims },
      select: {
        id: true,
        tenantId: true,
        email: true,
        role: true,
        status: true,
        mustChangePassword: true,
        firstName: true,
        lastName: true,
        fullName: true,
        phone: true,
        tenant: { select: { id: true, slug: true, name: true } },
        doctorProfile: { select: { fullName: true, specialty: true } },
        patientProfile: { select: { fullName: true, phone: true } },
        receptionistAssignments: { select: { clinicId: true } },
      },
    });
    if (user === null) {
      throw new InvalidAccessTokenError();
    }

    const fallbackFullName =
      user.fullName ||
      user.doctorProfile?.fullName ||
      user.patientProfile?.fullName ||
      user.email.split('@')[0] ||
      '';
    const split = splitFullName(fallbackFullName);
    const firstName = user.firstName || split.firstName;
    const lastName = user.lastName || split.lastName;
    const fullName = user.fullName || buildFullName(firstName, lastName);
    const phone = user.phone ?? user.patientProfile?.phone ?? null;

    return {
      id: user.id,
      tenantId: user.tenantId,
      tenant: user.tenant,
      email: user.email,
      role: user.role,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
      sessionId,
      profile: {
        firstName,
        lastName,
        fullName,
        phone,
        specialty: user.doctorProfile?.specialty ?? null,
      },
      assignedClinicIds:
        user.role === 'RECEPTIONIST'
          ? user.receptionistAssignments.map((assignment) => assignment.clinicId)
          : [],
    };
  }

  /**
   * Self-service profile update (PATCH /auth/me): keeps User and role profile
   * (DoctorProfile / PatientProfile) synchronized in one transaction.
   */
  async updateMe(auth: AuthContext, input: UpdateMeDto) {
    if (
      input.firstName === undefined &&
      input.lastName === undefined &&
      input.phone === undefined &&
      input.bio === undefined
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_ERROR',
        message: 'At least one profile field must be provided',
      });
    }
    if (input.bio !== undefined && auth.role !== 'DOCTOR') {
      throw new ProfileFieldForbiddenError();
    }

    await this.db.$transaction(async (tx) => {
      const current = await tx.user.findUnique({
        where: { id: auth.userId },
        select: {
          id: true,
          role: true,
          firstName: true,
          lastName: true,
          fullName: true,
          phone: true,
          doctorProfile: { select: { userId: true } },
          patientProfile: { select: { userId: true, phone: true } },
        },
      });
      if (current === null) {
        throw new InvalidAccessTokenError();
      }

      const nextFirst = input.firstName !== undefined ? input.firstName.trim() : current.firstName;
      const nextLast = input.lastName !== undefined ? input.lastName.trim() : current.lastName;
      const nextFull = buildFullName(nextFirst, nextLast) || current.fullName;
      const nextPhone = input.phone !== undefined ? input.phone.trim() : current.phone;

      await tx.user.update({
        where: { id: auth.userId },
        data: {
          firstName: nextFirst,
          lastName: nextLast,
          fullName: nextFull,
          ...(input.phone !== undefined ? { phone: nextPhone } : {}),
        },
      });

      if (current.doctorProfile !== null) {
        await tx.doctorProfile.update({
          where: { userId: auth.userId },
          data: {
            firstName: nextFirst,
            lastName: nextLast,
            fullName: nextFull,
            ...(input.phone !== undefined ? { phone: nextPhone } : {}),
            ...(input.bio !== undefined ? { bio: input.bio.trim() } : {}),
          },
        });
      }

      if (current.patientProfile !== null) {
        await tx.patientProfile.update({
          where: { userId: auth.userId },
          data: {
            fullName: nextFull,
            ...(nextPhone !== null ? { phone: nextPhone } : {}),
          },
        });
      }
    });

    return this.me(auth.userId, auth.sessionId);
  }

  /**
   * Self-service password change (PATCH /auth/password): verifies current password,
   * clears mustChangePassword, revokes and deletes ALL AuthSession rows, and
   * blocklists the current access credential in Redis.
   */
  async changePassword(
    auth: AuthContext,
    input: ChangePasswordDto,
  ): Promise<{ passwordChanged: true }> {
    const user = await this.db.user.findUnique({
      where: { id: auth.userId },
      select: { id: true, passwordHash: true },
    });
    if (user === null) {
      throw new InvalidAccessTokenError();
    }

    const matches = await this.hasher.verify(input.currentPassword, user.passwordHash);
    if (!matches) {
      throw new CurrentPasswordInvalidError();
    }

    const newHash = await this.hasher.hash(input.newPassword);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: auth.userId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          sessionsInvalidBefore: now,
        },
      });
      await tx.authSession.deleteMany({ where: { userId: auth.userId } });
    });

    const ttlSeconds = Math.max(Math.floor(auth.exp - Date.now() / 1000), 1);
    await this.revocations.revoke(auth.jti, auth.sessionId, ttlSeconds);
    await this.revocations.revokeSessionId(auth.sessionId, this.config.authAccessTtlSeconds);
    return { passwordChanged: true };
  }

  /**
   * US3: silent renewal with strict rotation (research D3). Verification order:
   * cryptographic first (cheap), then registry digest lookup + status, then the
   * atomic conditional UPDATE — exactly one concurrent winner; every loser is
   * replay and permanently terminates the whole lineage (no grace window,
   * FR-005). Every rejection cause answers ONE generic localized failure.
   */
  async renew(rawRenewalToken: string): Promise<AuthTokens> {
    let claims: VerifiedRenewalClaims;
    try {
      claims = this.tokens.verifyRenewal(rawRenewalToken);
    } catch (error) {
      if (!(error instanceof TokenInvalidError)) {
        throw error;
      }
      this.logger.warn('auth renewal rejected reason=invalid_proof jti=unverifiable');
      throw new InvalidRenewalError();
    }

    const digest = this.tokens.digest(rawRenewalToken);
    const record = await this.registry.findActiveByDigest(digest);
    if (
      record === null ||
      record.expiresAt.getTime() <= Date.now() ||
      record.id !== claims.jti ||
      record.sessionId !== claims.sid ||
      record.userId !== claims.sub
    ) {
      this.logger.warn(
        `auth renewal rejected reason=no_outstanding_record userId=${claims.sub} sessionId=${claims.sid}`,
      );
      throw new InvalidRenewalError();
    }

    if (record.status === 'REVOKED') {
      this.logger.warn(
        `auth renewal rejected reason=revoked_session userId=${claims.sub} sessionId=${claims.sid}`,
      );
      throw new InvalidRenewalError();
    }

    try {
      if (await this.revocations.isSessionRevoked(claims.sid)) {
        this.logger.warn(
          `auth renewal rejected reason=session_revoked userId=${claims.sub} sessionId=${claims.sid}`,
        );
        throw new InvalidRenewalError();
      }
    } catch (error) {
      if (error instanceof InvalidRenewalError) {
        throw error;
      }
      this.logger.warn(
        `auth renewal rejected reason=revocation_check_unavailable userId=${claims.sub} sessionId=${claims.sid}`,
      );
      throw new InvalidRenewalError();
    }

    const replacementJti = randomUUID();
    let identity: {
      role: Role;
      tenantId: string | null;
      status: 'ACTIVE' | 'SUSPENDED';
      sessionsInvalidBefore: Date;
      tenant: { status: TenantStatus } | null;
    } | null;
    try {
      identity = await this.db.user.findUnique({
        where: { id: claims.sub },
        select: {
          role: true,
          tenantId: true,
          status: true,
          sessionsInvalidBefore: true,
          tenant: { select: { status: true } },
        },
      });
    } catch {
      this.logger.warn(
        `auth renewal rejected reason=account_unreadable userId=${claims.sub} sessionId=${claims.sid}`,
      );
      throw new InvalidRenewalError();
    }
    const tenantInactive =
      identity !== null && identity.role !== 'SUPER_ADMIN' && identity.tenant?.status !== 'ACTIVE';
    if (
      identity === null ||
      identity.status !== 'ACTIVE' ||
      tenantInactive ||
      claims.iat * 1000 < identity.sessionsInvalidBefore.getTime()
    ) {
      if (identity?.status === 'SUSPENDED') {
        await this.registry.revokeAllSessionsForUser(claims.sub);
      }
      this.logger.warn(
        `auth renewal rejected reason=live_account userId=${claims.sub} sessionId=${claims.sid}`,
      );
      throw new InvalidRenewalError();
    }
    const accessToken = this.tokens.signAccessToken(
      {
        sub: claims.sub,
        role: identity.role,
        tid: identity.tenantId,
        sid: claims.sid,
        jti: randomUUID(),
      },
      this.config.authAccessTtlSeconds,
    );
    const expiresAt = new Date(Date.now() + this.config.authRenewalTtlSeconds * 1000);
    const replacementToken = this.tokens.signRenewalToken(
      { sub: claims.sub, sid: claims.sid, jti: replacementJti, typ: 'renewal' },
      this.config.authRenewalTtlSeconds,
    );

    const outcome = await this.registry.rotate(record.id, {
      id: replacementJti,
      digest: this.tokens.digest(replacementToken),
      expiresAt,
    });

    if (outcome === 'REPLAY') {
      this.logger.warn(
        `auth.replay_detected: session lineage revoked userId=${claims.sub} sessionId=${claims.sid}`,
      );
      throw new InvalidRenewalError();
    }

    this.logger.log(`auth renewal success userId=${claims.sub} sessionId=${claims.sid}`);
    return { accessToken, renewalToken: replacementToken };
  }

  /**
   * Sign-out blocklists the presented access credential, revokes the session's
   * renewal lineage in PostgreSQL, and marks the session id revoked for the
   * access-token lifetime. If any write fails, sign-out does not report success.
   */
  async signOut(auth: AuthContext): Promise<{ signedOut: true }> {
    const ttlSeconds = Math.max(Math.floor(auth.exp - Date.now() / 1000), 1);
    await this.revocations.revoke(auth.jti, auth.sessionId, ttlSeconds);
    await this.registry.revokeSession(auth.sessionId);
    await this.revocations.revokeSessionId(auth.sessionId, this.config.authAccessTtlSeconds);
    this.logger.log(
      `event=session_revoked userId=${auth.userId} sessionId=${auth.sessionId} credentialId=${auth.jti} ttlSeconds=${ttlSeconds}`,
    );
    return { signedOut: true };
  }

  /**
   * Issues one credential pair bound to a fresh session lineage: access proof
   * (~15 min) + renewal proof (~7 days) sharing the same `sid`, the renewal
   * record persisted as a sha256 digest BEFORE the response leaves the server.
   */
  private async issueSessionPair(
    userId: string,
    role: Role,
    tenantId: string | null,
  ): Promise<{ tokens: AuthTokens; sessionId: string }> {
    const sessionId = randomUUID();
    const renewalJti = randomUUID();
    const accessToken = this.tokens.signAccessToken(
      { sub: userId, role, tid: tenantId, sid: sessionId, jti: randomUUID() },
      this.config.authAccessTtlSeconds,
    );
    const expiresAt = new Date(Date.now() + this.config.authRenewalTtlSeconds * 1000);
    const renewalToken = this.tokens.signRenewalToken(
      { sub: userId, sid: sessionId, jti: renewalJti, typ: 'renewal' },
      this.config.authRenewalTtlSeconds,
    );
    await this.registry.openSession(
      userId,
      sessionId,
      renewalJti,
      this.tokens.digest(renewalToken),
      expiresAt,
    );
    return { tokens: { accessToken, renewalToken }, sessionId };
  }
}
