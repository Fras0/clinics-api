import { IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  readonly currentPassword!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  readonly newPassword!: string;
}
