import type { ExecutionContext } from '@nestjs/common';
import { Logger, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@prisma/client';

import { ROLES_KEY } from '../../src/common/decorators/roles.decorator';
import { RolesGuard } from '../../src/common/guards/roles.guard';
import type { AuthContext } from '../../src/common/guards/jwt-auth.guard';
import { ForbiddenAccessError } from '../../src/modules/auth/errors';

interface CapturedLog {
  level: 'log' | 'warn';
  message: string;
}

function authContext(overrides?: Partial<AuthContext>): AuthContext {
  return {
    userId: 'user-0001',
    role: 'DOCTOR',
    sessionId: 'session-0001',
    jti: 'credential-0001',
    exp: 4_102_444_800,
    ...overrides,
  };
}

/**
 * Fresh metadata carriers per test so declarations never leak between cases.
 * The request handed to the guard carries NO headers and NO token material at
 * all — authorization may use ONLY the populated AuthContext.
 */
function createContext(
  declaredRoles: Role[] | undefined,
  auth: AuthContext | undefined,
): ExecutionContext {
  const handler = function underTest(): void {};
  const controller = class Controller {};
  if (declaredRoles !== undefined) {
    SetMetadata(ROLES_KEY, declaredRoles)(handler);
  }
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({
        originalUrl: '/api/v1/demo/admin-only',
        ...(auth === undefined ? {} : { authContext: auth }),
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard (unit)', () => {
  let guard: RolesGuard;
  let capturedLogs: CapturedLog[];

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      capturedLogs.push({ level: 'log', message: String(message) });
      return undefined as never;
    });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      capturedLogs.push({ level: 'warn', message: String(message) });
      return undefined as never;
    });
  });

  beforeEach(() => {
    capturedLogs = [];
    guard = new RolesGuard(new Reflector());
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  it('allows ANY populated AuthContext when no role metadata is declared', () => {
    expect(guard.canActivate(createContext(undefined, authContext({ role: 'DOCTOR' })))).toBe(
      true,
    );
    expect(guard.canActivate(createContext(undefined, authContext({ role: 'PATIENT' })))).toBe(
      true,
    );
  });

  it('allows when the declared set is EMPTY', () => {
    expect(
      guard.canActivate(createContext([], authContext({ role: 'RECEPTIONIST' }))),
    ).toBe(true);
  });

  it('allows a caller whose role IS in the declared set', () => {
    expect(
      guard.canActivate(createContext(['ADMIN', 'DOCTOR'], authContext({ role: 'DOCTOR' }))),
    ).toBe(true);
  });

  it('throws ForbiddenAccessError carrying the exact filter shape when the role is NOT declared', () => {
    let caught: unknown;
    try {
      guard.canActivate(createContext(['ADMIN'], authContext({ role: 'DOCTOR' })));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ForbiddenAccessError);
    if (!(caught instanceof ForbiddenAccessError)) {
      throw new Error('expected ForbiddenAccessError');
    }
    const typed = caught as ForbiddenAccessError & {
      i18nKey: string;
      httpStatus: number;
      errorCategory: string;
    };
    expect(typed.i18nKey).toBe('auth.forbidden');
    expect(typed.httpStatus).toBe(403);
    expect(typed.errorCategory).toBe('FORBIDDEN');
  });

  it('never reads headers or tokens — only the populated AuthContext', () => {
    // No `headers` property exists anywhere on this request; a permitted role
    // must pass purely on claims already attached by JwtAuthGuard.
    expect(guard.canActivate(createContext(['ADMIN'], authContext({ role: 'ADMIN' })))).toBe(
      true,
    );
  });

  it('emits event=authz_forbidden with userId, role, requiredCount and path on denial', () => {
    try {
      guard.canActivate(
        createContext(['ADMIN'], authContext({ role: 'DOCTOR', userId: 'user-42' })),
      );
      throw new Error('denial was expected');
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenAccessError);
    }

    const forbiddenLines = capturedLogs
      .filter((entry) => entry.message.includes('event=authz_forbidden'))
      .map((entry) => entry.message);
    expect(forbiddenLines.length).toBeGreaterThan(0);
    const line = forbiddenLines[0] ?? '';
    expect(line).toContain('userId=user-42');
    expect(line).toContain('role=DOCTOR');
    expect(line).toContain('requiredCount=1');
    expect(line).toContain('path=/api/v1/demo/admin-only');
  });
});
