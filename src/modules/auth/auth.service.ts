import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import type { PrismaClient, Role } from '@prisma/client';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { EmailTakenError } from '../users/errors';
import { PasswordHashService } from '../users/password-hash.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';

import { DUMMY_BCRYPT_HASH } from './auth.constants';
import { RegisterDto } from './dto/register.dto';
import {
  AccountExistsError,
  InvalidAccessTokenError,
  InvalidCredentialsError,
  InvalidRenewalError,
  TokenInvalidError,
} from './errors';
import { RevocationRegistryService } from './revocation-registry.service';
import { SessionRegistryService } from './session-registry.service';
import { TokenService, type VerifiedRenewalClaims } from './token.service';

export type AuthTokens = { accessToken: string; renewalToken: string };
export type PublicUser = { id: string; email: string; role: Role };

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
  async register(input: RegisterDto): Promise<{ user: PublicUser; tokens: AuthTokens }> {
    const account = await this.users
      .provisionAccount({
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

    const { tokens, sessionId } = await this.issueSessionPair(account.id, account.role);
    this.logger.log(`auth sign-in success userId=${account.id} sessionId=${sessionId}`);
    return {
      user: { id: account.id, email: account.email, role: account.role },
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
  async login(email: string, password: string): Promise<{ user: PublicUser; tokens: AuthTokens }> {
    const canonicalEmail = email.trim().toLowerCase();
    const user = await this.db.user.findUnique({ where: { email: canonicalEmail } });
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

    const { tokens, sessionId } = await this.issueSessionPair(user.id, user.role);
    this.logger.log(`auth sign-in success userId=${user.id} sessionId=${sessionId}`);
    return { user: { id: user.id, email: user.email, role: user.role }, tokens };
  }

  /**
   * US2: identity resolution for GET /auth/me — verified claims are re-checked
   * against the database so deleted identities fail closed.
   */
  async me(
    userIdFromClaims: string,
    sessionId: string,
  ): Promise<{
    id: string;
    email: string;
    role: Role;
    sessionId: string;
  }> {
    const user = await this.db.user.findUnique({
      where: { id: userIdFromClaims },
      select: { id: true, email: true, role: true },
    });
    if (user === null) {
      throw new InvalidAccessTokenError();
    }
    return { ...user, sessionId };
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
      status: 'ACTIVE' | 'SUSPENDED';
      sessionsInvalidBefore: Date;
    } | null;
    try {
      identity = await this.db.user.findUnique({
        where: { id: claims.sub },
        select: { role: true, status: true, sessionsInvalidBefore: true },
      });
    } catch {
      this.logger.warn(
        `auth renewal rejected reason=account_unreadable userId=${claims.sub} sessionId=${claims.sid}`,
      );
      throw new InvalidRenewalError();
    }
    if (
      identity === null ||
      identity.status !== 'ACTIVE' ||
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
      { sub: claims.sub, role: identity.role, sid: claims.sid, jti: randomUUID() },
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
  ): Promise<{ tokens: AuthTokens; sessionId: string }> {
    const sessionId = randomUUID();
    const renewalJti = randomUUID();
    const accessToken = this.tokens.signAccessToken(
      { sub: userId, role, sid: sessionId, jti: randomUUID() },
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
