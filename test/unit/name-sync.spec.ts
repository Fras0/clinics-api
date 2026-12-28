import { buildFullName, splitFullName } from '../../src/modules/users/name-sync';

describe('name-sync helpers (unit)', () => {
  it('builds a trimmed combined fullName from firstName and lastName', () => {
    expect(buildFullName(' Sara ', ' Al-Qahtani ')).toBe('Sara Al-Qahtani');
    expect(buildFullName('Omar', '')).toBe('Omar');
    expect(buildFullName('', 'Hassan')).toBe('Hassan');
  });

  it('splits a fullName into firstName and lastName preserving multi-word surnames', () => {
    expect(splitFullName('  Sara   Al Qahtani  ')).toEqual({
      firstName: 'Sara',
      lastName: 'Al Qahtani',
      fullName: 'Sara Al Qahtani',
    });
    expect(splitFullName('Madonna')).toEqual({
      firstName: 'Madonna',
      lastName: '',
      fullName: 'Madonna',
    });
    expect(splitFullName('   ')).toEqual({
      firstName: '',
      lastName: '',
      fullName: '',
    });
  });
});
