import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';

import { ClinicalAuditContext } from '../../src/common/audit/clinical-audit-context';
import { ClinicalAuditInterceptor } from '../../src/common/audit/clinical-audit.interceptor';
import { ClinicalAuditService } from '../../src/common/audit/clinical-audit.service';
import type { AuthContext } from '../../src/common/guards/jwt-auth.guard';

const tenantA = '11111111-1111-4111-8111-111111111111';
const patientA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const patientB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function auth(overrides: Partial<AuthContext>): AuthContext {
  return {
    userId: patientA,
    role: 'PATIENT',
    tenantId: tenantA,
    sessionId: 'session-1',
    jti: 'jti-1',
    exp: 4_102_444_800,
    ...overrides,
  };
}

function makeContext(
  requestAuth: AuthContext | undefined,
  params: Record<string, string | undefined>,
): ExecutionContext {
  const handler = function auditedHandler(): void {};
  return {
    getHandler: () => handler,
    getClass: () => class Controller {},
    switchToHttp: () => ({
      getRequest: () => ({
        authContext: requestAuth,
        params,
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('ClinicalAuditInterceptor', () => {
  let auditService: { record: jest.Mock };
  let auditContext: ClinicalAuditContext;
  let interceptor: ClinicalAuditInterceptor;

  beforeEach(() => {
    auditService = { record: jest.fn().mockResolvedValue(undefined) };
    auditContext = new ClinicalAuditContext();
    interceptor = new ClinicalAuditInterceptor(
      new Reflector(),
      auditService as unknown as ClinicalAuditService,
      auditContext,
    );
    jest.spyOn(Reflector.prototype, 'get').mockReturnValue('MEDICAL_HISTORY');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('skips audit on granted patient self-read (FR-034)', async () => {
    const next: CallHandler = { handle: () => of({ items: [] }) };
    auditContext.setSubjectPatient(patientA);

    await lastValueFrom(
      interceptor.intercept(
        makeContext(auth({ userId: patientA, role: 'PATIENT' }), { patientId: patientA }),
        next,
      ),
    );

    expect(auditService.record).not.toHaveBeenCalled();
  });

  it('records REFUSED when a patient attempts another patient history (404 path)', async () => {
    const denied = Object.assign(new Error('not found'), { status: 404 });
    const next: CallHandler = { handle: () => throwError(() => denied) };

    await expect(
      lastValueFrom(
        interceptor.intercept(
          makeContext(auth({ userId: patientA, role: 'PATIENT' }), { patientId: patientB }),
          next,
        ),
      ),
    ).rejects.toBe(denied);

    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: tenantA,
        requesterId: patientA,
        requesterRole: 'PATIENT',
        subjectPatientId: patientB,
        resource: 'MEDICAL_HISTORY',
        outcome: 'REFUSED',
      }),
    );
  });

  it('records GRANTED for a treating doctor read', async () => {
    const next: CallHandler = { handle: () => of({ items: [] }) };
    auditContext.setSubjectPatient(patientA);

    await lastValueFrom(
      interceptor.intercept(
        makeContext(auth({ userId: 'doctor-1', role: 'DOCTOR' }), { patientId: patientA }),
        next,
      ),
    );

    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: tenantA,
        requesterRole: 'DOCTOR',
        subjectPatientId: patientA,
        outcome: 'GRANTED',
      }),
    );
  });
});
