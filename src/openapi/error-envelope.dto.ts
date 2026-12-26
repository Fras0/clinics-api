import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

class ErrorEnvelopeDetailsDto {
  @ApiProperty({ example: 12, minimum: 1 })
  retryAfterSeconds!: number;
}

/**
 * Standard clinic error body documented on the OpenAPI catalog (FR-003).
 * Live responses remain localized; this model describes the envelope shape.
 */
export class ErrorEnvelopeDto {
  @ApiProperty({ example: 429 })
  statusCode!: number;

  @ApiProperty({
    example: 'Too many requests. Try again in 12 seconds.',
    description:
      'Localized message. Follows Accept-Language or x-custom-lang; English by default, Arabic when requested.',
  })
  message!: string | string[];

  @ApiProperty({
    enum: [
      'VALIDATION_ERROR',
      'NOT_FOUND',
      'INTERNAL_SERVER_ERROR',
      'AUTHENTICATION_ERROR',
      'CONFLICT',
      'FORBIDDEN',
      'SERVICE_UNAVAILABLE',
      'RATE_LIMITED',
    ],
  })
  error!: string;

  @ApiProperty({ example: '2026-12-26T16:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ example: '/api/v1/auth/login' })
  path!: string;

  @ApiPropertyOptional({ type: ErrorEnvelopeDetailsDto })
  details?: ErrorEnvelopeDetailsDto;
}
