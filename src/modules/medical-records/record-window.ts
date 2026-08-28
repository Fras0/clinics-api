const MS_PER_HOUR = 60 * 60 * 1000;

/** FR-002a — creation is allowed until `hours` after the visit ends. */
export function isWithinCreationDeadline(visitEnd: Date, now: Date, hours: number): boolean {
  return now.getTime() - visitEnd.getTime() <= hours * MS_PER_HOUR;
}

/** FR-006 — direct amendments are allowed until `hours` after the record was created. */
export function isWithinAmendmentWindow(createdAt: Date, now: Date, hours: number): boolean {
  return now.getTime() - createdAt.getTime() <= hours * MS_PER_HOUR;
}
