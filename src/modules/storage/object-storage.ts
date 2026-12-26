export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

export interface PresignPutInput {
  readonly key: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly expiresInSeconds: number;
}

export interface PresignPutResult {
  readonly url: string;
  readonly headers: {
    readonly 'Content-Type': string;
    readonly 'Content-Length': string;
  };
  readonly expiresAt: Date;
}

export interface PresignGetInput {
  readonly key: string;
  readonly mimeType: string;
  readonly downloadFileName: string;
  readonly expiresInSeconds: number;
}

export interface PresignGetResult {
  readonly url: string;
  readonly expiresAt: Date;
}

export interface ObjectHead {
  readonly mimeType: string;
  readonly sizeBytes: number;
}

/**
 * Object-store port. Callers outside the storage module must not see AWS SDK types.
 */
export interface ObjectStorage {
  presignPut(input: PresignPutInput): Promise<PresignPutResult>;
  presignGet(input: PresignGetInput): Promise<PresignGetResult>;
  head(key: string): Promise<ObjectHead | undefined>;
  readPrefix(key: string, byteCount: number): Promise<Uint8Array | undefined>;
  ensureBucket(input: { readonly name: string; readonly corsOrigins: readonly string[] }): Promise<void>;
}
