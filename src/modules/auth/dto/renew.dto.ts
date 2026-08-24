import { IsNotEmpty, IsString } from 'class-validator';

/**
 * Boundary DTO for silent session renewal: the raw renewal credential as
 * received from the client.
 */
export class RenewDto {
  @IsString({ message: 'validation.renewalToken.required' })
  @IsNotEmpty({ message: 'validation.renewalToken.required' })
  readonly renewalToken!: string;
}
