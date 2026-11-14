import { ScanType } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';

export class CreateRadiologyRecordDto {
  @IsUUID('4', { message: 'validation.radiology.patient_id' })
  readonly patientId!: string;

  @IsString({ message: 'validation.radiology.storage_key' })
  @MinLength(1, { message: 'validation.radiology.storage_key' })
  readonly storageKey!: string;

  @IsEnum(ScanType, { message: 'validation.radiology.scan_type' })
  readonly scanType!: ScanType;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'validation.radiology.body_part' })
  @MinLength(1, { message: 'validation.radiology.body_part' })
  @MaxLength(100, { message: 'validation.radiology.body_part' })
  readonly bodyPart!: string;

  @IsString({ message: 'validation.radiology.display_name' })
  @MinLength(1, { message: 'validation.radiology.display_name' })
  readonly displayName!: string;

  @IsIn(['image/jpeg', 'image/png', 'application/pdf'], { message: 'validation.radiology.mime_type' })
  readonly mimeType!: 'image/jpeg' | 'image/png' | 'application/pdf';

  @IsInt({ message: 'validation.radiology.size_bytes' })
  @Min(1, { message: 'validation.radiology.size_bytes' })
  readonly sizeBytes!: number;

  @IsOptional()
  @IsString({ message: 'validation.radiology.impression_length' })
  @MaxLength(4000, { message: 'validation.radiology.impression_length' })
  readonly impression?: string;
}
