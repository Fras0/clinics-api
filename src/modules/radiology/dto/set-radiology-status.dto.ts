import { IsIn } from 'class-validator';

export class SetRadiologyStatusDto {
  @IsIn(['AVAILABLE', 'ARCHIVED'], { message: 'validation.radiology.status' })
  readonly status!: 'AVAILABLE' | 'ARCHIVED';
}
