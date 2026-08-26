import { DEFAULT_PAGE_SIZE, buildPage, toSkipTake } from '../../src/common/pagination';

describe('pagination helpers (FR-025)', () => {
  it('exposes a default page size of 20', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(20);
  });

  it('toSkipTake maps page 1 to skip 0', () => {
    expect(toSkipTake(1, 20)).toEqual({ skip: 0, take: 20 });
  });

  it('toSkipTake maps page 3 with pageSize 10 to skip 20', () => {
    expect(toSkipTake(3, 10)).toEqual({ skip: 20, take: 10 });
  });

  it('buildPage returns the items with page metadata and total', () => {
    const items = [{ id: 'a' }, { id: 'b' }];
    expect(buildPage(items, 2, 20, 42)).toEqual({
      items,
      page: 2,
      pageSize: 20,
      total: 42,
    });
  });

  it('buildPage preserves an empty items array', () => {
    expect(buildPage([], 1, DEFAULT_PAGE_SIZE, 0)).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });
  });
});
