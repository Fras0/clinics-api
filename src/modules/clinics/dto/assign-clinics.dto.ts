import { ArrayUnique, IsArray, IsUUID } from 'class-validator';

/**
 * Full replacement set of clinic assignments for a receptionist (FR-027).
 */
export class AssignClinicsDto {
  @IsArray({ message: 'validation.clinicIds.invalid' })
  @IsUUID('4', { each: true, message: 'validation.clinicIds.invalid' })
  @ArrayUnique({ message: 'validation.clinicIds.invalid' })
  readonly clinicIds!: string[];
}
