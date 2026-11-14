import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

import { assertDiagram, DiagramRulesError, type DiagramInput } from '../diagram-rules';

@ValidatorConstraint({ name: 'assertDiagram', async: false })
export class AssertDiagramConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    try {
      assertDiagram(args.object as DiagramInput, new Date());
      return true;
    } catch {
      return false;
    }
  }

  defaultMessage(args: ValidationArguments): string {
    try {
      assertDiagram(args.object as DiagramInput, new Date());
    } catch (error) {
      if (error instanceof DiagramRulesError && error.code === 'band_not_allowed') {
        return 'errors.diagrams.band_not_allowed';
      }
    }
    return 'errors.diagrams.invalid_dataset';
  }
}

export function AssertDiagram(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'assertDiagram',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: AssertDiagramConstraint,
    });
  };
}
