import { SetMetadata } from '@nestjs/common';
import type { Role } from '@prisma/client';

/** Metadata carrier read back by `RolesGuard` via `Reflector.getAllAndOverride`. */
export const ROLES_KEY = 'roles';

const DEFINED_ROLES: ReadonlySet<string> = new Set<string>([
  'SUPER_ADMIN',
  'ADMIN',
  'DOCTOR',
  'RECEPTIONIST',
  'PATIENT',
]);

/**
 * Fail-fast rejection (FR-008): thrown AT DECORATION TIME — i.e., module load /
 * bootstrap — when a declared role is not a member of the Prisma Role enum.
 */
export class RoleMetadataError extends Error {
  constructor(role: string) {
    super(
      `@Roles() received an undefined role "${role}" — expected SUPER_ADMIN | ADMIN | DOCTOR | RECEPTIONIST | PATIENT`,
    );
    this.name = 'RoleMetadataError';
  }
}

function assertDefinedRole(role: Role): void {
  if (typeof role !== 'string' || !DEFINED_ROLES.has(role)) {
    throw new RoleMetadataError(String(role));
  }
}

/**
 * Declares the business roles allowed to invoke a route or controller
 * (FR-002/003). Every element is validated eagerly against the Prisma Role
 * enum so a typo or dynamic mis-reference fails at startup/deployment rather
 * than silently failing open at first request.
 */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator =>
  ((target: object, key?: symbol | string, descriptor?: unknown) => {
    for (const role of roles) {
      assertDefinedRole(role);
    }
    const store = SetMetadata(ROLES_KEY, roles);
    if (descriptor === undefined && typeof target === 'function') {
      return store(target as () => void); // Class-target application.
    }
    return store(target, key as string | symbol, descriptor as TypedPropertyDescriptor<unknown>); // Method-target application.
  }) as unknown as MethodDecorator & ClassDecorator;
