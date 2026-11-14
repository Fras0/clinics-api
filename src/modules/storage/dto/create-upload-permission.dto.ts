import { IsIn, IsInt, IsString, IsUUID, Min } from 'class-validator';

const MIME_MESSAGE = 'errors.storage.invalid_mime_type';
const SIZE_MESSAGE = 'errors.storage.file_too_large';

export class CreateUploadPermissionDto {
  @IsUUID('4', { message: 'validation.storage.patient_id' })
  readonly patientId!: string;

  @IsIn(['RADIOLOGY', 'LAB_TEST'], { message: 'validation.storage.category' })
  readonly category!: 'RADIOLOGY' | 'LAB_TEST';

  @IsIn(['image/jpeg', 'image/png', 'application/pdf'], { message: MIME_MESSAGE })
  readonly mimeType!: 'image/jpeg' | 'image/png' | 'application/pdf';

  @IsInt({ message: SIZE_MESSAGE })
  @Min(1, { message: SIZE_MESSAGE })
  readonly sizeBytes!: number;

  @IsString({ message: 'errors.storage.display_name_invalid' })
  readonly displayName!: string;
}
