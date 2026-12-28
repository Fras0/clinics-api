import { IsIn } from 'class-validator';

export class UpdateUserStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED'])
  readonly status!: 'ACTIVE' | 'SUSPENDED';
}
