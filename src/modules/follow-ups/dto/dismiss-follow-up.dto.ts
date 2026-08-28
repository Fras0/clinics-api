import { IsString, Length } from 'class-validator';

/**
 * Boundary DTO for PATCH /follow-ups/:followUpId/dismiss (FR-030).
 */
export class DismissFollowUpDto {
  @IsString({ message: 'validation.followUps.dismissal_reason_required' })
  @Length(1, 500, { message: 'validation.followUps.dismissal_reason_required' })
  readonly reason!: string;
}
