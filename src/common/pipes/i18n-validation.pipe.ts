import {
  BadRequestException,
  HttpStatus,
  Injectable,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import { I18nService } from 'nestjs-i18n';
import { Observable } from 'rxjs';

/**
 * Global boundary-validation pipe (constitution III, FR-020): wraps ValidationPipe
 * so class-validator constraint messages — authored as i18n catalog keys on the
 * DTO — resolve to localized field-level messages per request locale.
 * Rejections carry the uniform envelope's `error: 'VALIDATION_ERROR'` marker so
 * the global filter can pass translations through untouched.
 */
@Injectable()
export class I18nValidationPipe extends ValidationPipe {
  constructor(private readonly i18n: I18nService) {
    super({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: (errors: ValidationError[]) => this.buildLocalizedException(errors),
    });
  }

  private async buildLocalizedException(errors: ValidationError[]): Promise<BadRequestException> {
    const messages = await this.collectMessages(errors);
    return new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      message: messages,
      error: 'VALIDATION_ERROR',
    });
  }

  private async collectMessages(errors: ValidationError[], prefix = ''): Promise<string[]> {
    const messages: string[] = [];
    for (const error of errors) {
      const propertyPath = prefix.length > 0 ? `${prefix}.${error.property}` : error.property;
      if (error.constraints) {
        for (const key of Object.keys(error.constraints)) {
          const catalogKey = error.constraints[key] ?? '';
          messages.push(await this.translateConstraint(catalogKey));
        }
      }
      if (error.children && error.children.length > 0) {
        messages.push(...(await this.collectMessages(error.children, propertyPath)));
      }
    }
    return messages;
  }

  private async translateConstraint(catalogKey: string): Promise<string> {
    try {
      const result = this.i18n.translate(catalogKey) as
        string | Promise<string> | Observable<string>;
      // Language is resolved per request by the registered HeaderResolver chain;
      // translate() without explicit lang uses it.
      const text = result instanceof Observable ? await this.firstValue(result) : await result;
      if (typeof text === 'string' && text.length > 0 && text !== catalogKey) {
        return text;
      }
    } catch {
      // fall through to raw key (parity gate should make this impossible)
    }
    return catalogKey;
  }

  private firstValue(source: Observable<string>): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      source.subscribe({
        next: resolve,
        error: (err) => reject(err instanceof Error ? err : new Error(String(err))),
        complete: () => reject(new Error('Translation observable completed without value')),
      });
    });
  }
}
