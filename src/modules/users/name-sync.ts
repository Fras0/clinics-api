/**
 * Pure name-synchronization helpers keeping `firstName`, `lastName`, and `fullName`
 * aligned across `User`, `DoctorProfile`, and `PatientProfile`.
 */
export function buildFullName(firstName: string, lastName: string): string {
  return `${firstName.trim()} ${lastName.trim()}`.trim();
}

export interface SplitNameResult {
  readonly firstName: string;
  readonly lastName: string;
  readonly fullName: string;
}

/**
 * Splits a combined `fullName` into `firstName` (first whitespace-delimited token)
 * and `lastName` (remaining tokens, or empty string if single-word).
 */
export function splitFullName(fullName: string): SplitNameResult {
  const normalized = fullName.trim().replace(/\s+/g, ' ');
  if (normalized.length === 0) {
    return { firstName: '', lastName: '', fullName: '' };
  }
  const spaceIndex = normalized.indexOf(' ');
  if (spaceIndex === -1) {
    return { firstName: normalized, lastName: '', fullName: normalized };
  }
  const firstName = normalized.slice(0, spaceIndex);
  const lastName = normalized.slice(spaceIndex + 1);
  return { firstName, lastName, fullName: normalized };
}
