import { Injectable, Scope } from '@nestjs/common';

/** Request-scoped stash for the subject patient once resolved by a service. */
@Injectable({ scope: Scope.REQUEST })
export class ClinicalAuditContext {
  private subjectPatientIdValue: string | undefined;

  setSubjectPatient(patientId: string): void {
    this.subjectPatientIdValue = patientId;
  }

  subjectPatientId(): string | undefined {
    return this.subjectPatientIdValue;
  }
}
