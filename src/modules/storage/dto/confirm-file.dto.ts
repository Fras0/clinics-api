import { IsString } from 'class-validator';

export class ConfirmFileDto {
  @IsString({ message: 'errors.storage.invalid_key' })
  readonly storageKey!: string;
}
