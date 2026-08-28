import { IsInt, IsString, Length, Min } from 'class-validator';

/**
 * Boundary DTO for POST /medical-records/:recordId/follow-up (FR-022, FR-023).
 * Booking-horizon upper bound is enforced in the service against APP_CONFIG.
 */
export class FlagFollowUpDto {
  @IsInt({ message: 'validation.followUps.timeframe_days_positive' })
  @Min(1, { message: 'validation.followUps.timeframe_days_positive' })
  readonly timeframeDays!: number;

  @IsString({ message: 'validation.followUps.reason_required' })
  @Length(1, 500, { message: 'validation.followUps.reason_required' })
  readonly reason!: string;
}
