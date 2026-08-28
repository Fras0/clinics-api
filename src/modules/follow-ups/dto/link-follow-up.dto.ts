import { IsOptional, IsString, IsUUID, Length } from 'class-validator';

/**
 * Boundary DTO for POST /follow-ups/:followUpId/link (FR-028, FR-028b).
 */
export class LinkFollowUpDto {
  @IsUUID('4')
  readonly appointmentId!: string;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  readonly substitutedDoctorReason?: string;
}
