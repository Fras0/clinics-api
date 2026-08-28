import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** Boundary DTO for POST /appointments/:appointmentId/late-entry-grant (FR-002a). */
export class CreateLateEntryGrantDto {
  @IsString({ message: 'validation.medicalRecords.late_entry_reason_required' })
  @IsNotEmpty({ message: 'validation.medicalRecords.late_entry_reason_required' })
  @MaxLength(500, { message: 'validation.medicalRecords.late_entry_reason_required' })
  readonly reason!: string;
}
