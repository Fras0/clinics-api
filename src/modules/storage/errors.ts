import type { ErrorCategory } from '../../common/filters/http-exception.filter';

export abstract class StorageDomainError extends Error {
  abstract readonly i18nKey: string;
  abstract readonly httpStatus: number;
  abstract readonly errorCategory: ErrorCategory;

  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class StorageInvalidMimeTypeError extends StorageDomainError {
  readonly i18nKey = 'storage.invalid_mime_type';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('Only JPEG, PNG, and PDF files are allowed');
  }
}

export class StorageFileTooLargeError extends StorageDomainError {
  readonly i18nKey = 'storage.file_too_large';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The file is empty or larger than the allowed size');
  }
}

export class StorageDisplayNameInvalidError extends StorageDomainError {
  readonly i18nKey = 'storage.display_name_invalid';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The file name is empty or longer than 255 characters');
  }
}

export class StorageInvalidKeyError extends StorageDomainError {
  readonly i18nKey = 'storage.invalid_key';
  readonly httpStatus = 400;
  readonly errorCategory = 'VALIDATION_ERROR' as const;

  constructor() {
    super('The storage key is not valid');
  }
}

export class StorageObjectNotFoundError extends StorageDomainError {
  readonly i18nKey = 'storage.object_not_found';
  readonly httpStatus = 404;
  readonly errorCategory = 'NOT_FOUND' as const;

  constructor() {
    super('The file was not found');
  }
}

export class StorageUploadMismatchError extends StorageDomainError {
  readonly i18nKey = 'storage.upload_mismatch';
  readonly httpStatus = 409;
  readonly errorCategory = 'CONFLICT' as const;

  constructor() {
    super('The stored file does not match the declared type or size');
  }
}

export class StorageUnavailableError extends StorageDomainError {
  readonly i18nKey = 'storage.unavailable';
  readonly httpStatus = 503;
  readonly errorCategory = 'SERVICE_UNAVAILABLE' as const;

  constructor(message = 'File storage is temporarily unavailable') {
    super(message);
  }
}
