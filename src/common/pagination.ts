export const DEFAULT_PAGE_SIZE = 20;

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/** Convert 1-based page coordinates into Prisma skip/take. Assumes validated input. */
export function toSkipTake(page: number, pageSize: number): { skip: number; take: number } {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

/** Build the standard page envelope from already-fetched items and a total count. */
export function buildPage<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
  total: number,
): Page<T> {
  return { items, page, pageSize, total };
}
