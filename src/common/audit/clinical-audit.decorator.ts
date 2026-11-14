import { SetMetadata } from '@nestjs/common';

export type ClinicalAuditResource =
  | 'MEDICAL_RECORD'
  | 'MEDICAL_HISTORY'
  | 'PRESCRIPTION'
  | 'FOLLOW_UP'
  | 'RADIOLOGY_RECORD'
  | 'DIAGNOSTIC_DIAGRAM';

export const CLINICAL_AUDIT_RESOURCE_KEY = 'clinicalAuditResource';

/** Marks a handler as an auditable clinical read (FR-034). */
export const AuditsClinicalAccess = (resource: ClinicalAuditResource): MethodDecorator =>
  SetMetadata(CLINICAL_AUDIT_RESOURCE_KEY, resource);
