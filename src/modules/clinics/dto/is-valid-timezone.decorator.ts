import { registerDecorator, type ValidationOptions } from 'class-validator';

import { isValidTimezone } from '../../../common/time/clinic-time';

/** Rejects strings that are not valid IANA timezones (FR-031). */
export function IsValidTimezone(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isValidTimezone',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && isValidTimezone(value);
        },
        defaultMessage(): string {
          return 'validation.clinic.timezone';
        },
      },
    });
  };
}
