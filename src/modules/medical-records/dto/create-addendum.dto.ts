import { IsNotEmpty, IsString } from 'class-validator';

/** Boundary DTO for POST /medical-records/:recordId/addenda (FR-007a). */
export class CreateAddendumDto {
  @IsString({ message: 'validation.medicalRecords.addendum_body_required' })
  @IsNotEmpty({ message: 'validation.medicalRecords.addendum_body_required' })
  readonly body!: string;
}
