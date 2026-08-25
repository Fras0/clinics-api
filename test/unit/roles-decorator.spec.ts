import { Reflector } from '@nestjs/core';
import type { Role } from '@prisma/client';

import {
  RoleMetadataError,
  ROLES_KEY,
  Roles,
} from '../../src/common/decorators/roles.decorator';

/**
 * FR-008 (fail-fast): @Roles(...) stores a Role[] under ROLES_KEY for BOTH
 * target kinds, and referencing an undefined role string THROWS at decoration
 * time — i.e., module load / startup — never lazily at request time.
 */
describe('Roles decorator (unit)', () => {
  const reflector = new Reflector();

  describe('metadata storage', () => {
    it('stores the declared Role[] under ROLES_KEY on a METHOD target', () => {
      class Probe {
        @Roles('ADMIN', 'DOCTOR')
        handler(): void {}
      }

      expect(
        reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
          Probe.prototype['handler'],
          Probe,
        ]),
      ).toEqual(['ADMIN', 'DOCTOR']);
    });

    it('stores the declared Role[] under ROLES_KEY on a CLASS target', () => {
      class ClassProbe {}

      Roles('RECEPTIONIST')(ClassProbe);

      expect(reflector.get<Role[]>(ROLES_KEY, ClassProbe)).toEqual(['RECEPTIONIST']);
    });

    it('lets the METHOD declaration win over the CLASS declaration', () => {
      class Overridden {
        @Roles('ADMIN')
        handler(): void {}
      }

      Roles('PATIENT')(Overridden);

      expect(
        reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
          Overridden.prototype['handler'],
          Overridden,
        ]),
      ).toEqual(['ADMIN']);
    });
  });

  describe('eager validation (FR-008)', () => {
    it.each(['NO_SUCH_ROLE', 'admin', 'SUPERUSER'])( 
      'throws RoleMetadataError when decorating with the undefined role %s',
      (bogus) => {
        const badRole = bogus as unknown as Role;

        expect(() => Roles(badRole)(class Bogus {})).toThrow(RoleMetadataError);
      },
    );

    it('throws AT DECORATION TIME — while the class is being defined', () => {
      const badRole = 'WIZARD' as unknown as Role;

      expect(() => {
        class BrokenAtLoad {
          @Roles(badRole)
          handler(): void {}
        }
        void BrokenAtLoad;
      }).toThrow(RoleMetadataError);
    });

    it('accepts every Prisma-defined role without throwing', () => {
      expect(() =>
        Roles('ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT')(class AllRoles {}),
      ).not.toThrow();
    });
  });
});
