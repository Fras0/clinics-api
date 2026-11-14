import type { Role } from '@prisma/client';

export type RadiologyListScope = 'all' | 'authored-only' | 'none';

export interface RadiologyAccessSubject {
  readonly role: Role;
  readonly userId: string;
  readonly isTreatingDoctor: boolean;
}

export interface RadiologyMutableRecord {
  readonly authorId: string;
}

/** Who may read a patient's radiology list. Callers load `isTreatingDoctor` themselves. */
export function listScope(subject: RadiologyAccessSubject): RadiologyListScope {
  switch (subject.role) {
    case 'ADMIN':
    case 'PATIENT':
      return 'all';
    case 'DOCTOR':
      return subject.isTreatingDoctor ? 'all' : 'authored-only';
    default:
      return 'none';
  }
}

/** Impression replacement and archive are limited to the author or an administrator. */
export function canMutate(subject: RadiologyAccessSubject, record: RadiologyMutableRecord): boolean {
  if (subject.role === 'ADMIN') {
    return true;
  }
  return subject.userId === record.authorId;
}
