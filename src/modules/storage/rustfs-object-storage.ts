import {
  CreateBucketCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  GetObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { APP_CONFIG, type ApplicationConfiguration } from '../../config/configuration';
import { contentDisposition } from './content-disposition';
import { StorageUnavailableError } from './errors';
import type {
  ObjectHead,
  ObjectStorage,
  PresignGetInput,
  PresignGetResult,
  PresignPutInput,
  PresignPutResult,
} from './object-storage';

/**
 * Path-style S3 adapter for pinned RustFS. One client talks to the in-network
 * endpoint; the other only presigns against the browser-reachable host.
 */
@Injectable()
export class RustfsObjectStorage implements ObjectStorage, OnModuleInit, OnModuleDestroy {
  private readonly internal: S3Client;
  private readonly presign: S3Client;
  private readonly bucket: string;

  constructor(@Inject(APP_CONFIG) private readonly config: ApplicationConfiguration) {
    this.bucket = config.storage.bucket;
    this.internal = this.createClient(config.storage.endpoint);
    this.presign = this.createClient(config.storage.publicEndpoint);
  }

  async onModuleInit(): Promise<void> {
    await this.ensureBucket({
      name: this.bucket,
      corsOrigins: this.config.storage.corsOrigins,
    });
  }

  onModuleDestroy(): void {
    this.internal.destroy();
    this.presign.destroy();
  }

  async presignPut(input: PresignPutInput): Promise<PresignPutResult> {
    await this.assertReachable();
    try {
      const url = await getSignedUrl(
        this.presign,
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: input.key,
          ContentType: input.mimeType,
          ContentLength: input.sizeBytes,
        }),
        { expiresIn: input.expiresInSeconds },
      );
      return {
        url,
        headers: {
          'Content-Type': input.mimeType,
          'Content-Length': String(input.sizeBytes),
        },
        expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
      };
    } catch (error) {
      throw toUnavailable(error);
    }
  }

  async presignGet(input: PresignGetInput): Promise<PresignGetResult> {
    await this.assertReachable();
    try {
      const url = await getSignedUrl(
        this.presign,
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: input.key,
          ResponseContentType: input.mimeType,
          ResponseContentDisposition: contentDisposition(input.downloadFileName),
        }),
        { expiresIn: input.expiresInSeconds },
      );
      return {
        url,
        expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
      };
    } catch (error) {
      throw toUnavailable(error);
    }
  }

  async readPrefix(key: string, byteCount: number): Promise<Uint8Array | undefined> {
    try {
      const result = await this.internal.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: `bytes=0-${Math.max(byteCount, 1) - 1}`,
        }),
      );
      if (result.Body === undefined) {
        return undefined;
      }
      const bytes = await result.Body.transformToByteArray();
      return bytes.subarray(0, byteCount);
    } catch (error) {
      if (isMissingObject(error)) {
        return undefined;
      }
      throw toUnavailable(error);
    }
  }

  async head(key: string): Promise<ObjectHead | undefined> {
    try {
      const result = await this.internal.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        mimeType: result.ContentType ?? '',
        sizeBytes: result.ContentLength ?? 0,
      };
    } catch (error) {
      if (isMissingObject(error)) {
        return undefined;
      }
      throw toUnavailable(error);
    }
  }

  async ensureBucket(input: {
    name: string;
    corsOrigins: readonly string[];
  }): Promise<void> {
    try {
      await this.internal.send(new HeadBucketCommand({ Bucket: input.name }));
    } catch (error) {
      if (!isMissingBucket(error)) {
        throw toUnavailable(error);
      }
      try {
        await this.internal.send(new CreateBucketCommand({ Bucket: input.name }));
      } catch (createError) {
        if (!isBucketAlreadyExists(createError)) {
          throw toUnavailable(createError);
        }
      }
    }

    try {
      await this.internal.send(
        new PutBucketCorsCommand({
          Bucket: input.name,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: [...input.corsOrigins],
                AllowedMethods: ['PUT', 'GET', 'HEAD'],
                AllowedHeaders: ['*'],
                ExposeHeaders: ['ETag'],
              },
            ],
          },
        }),
      );
    } catch (error) {
      throw toUnavailable(error);
    }
  }

  private async assertReachable(): Promise<void> {
    try {
      await this.internal.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      throw toUnavailable(error);
    }
  }

  private createClient(endpoint: string): S3Client {
    return new S3Client({
      region: this.config.storage.region,
      endpoint,
      forcePathStyle: this.config.storage.forcePathStyle,
      credentials: {
        accessKeyId: this.config.storage.accessKey,
        secretAccessKey: this.config.storage.secretKey,
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 2,
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 3_000,
        requestTimeout: 10_000,
      }),
    });
  }
}

function toUnavailable(error: unknown): StorageUnavailableError {
  if (error instanceof StorageUnavailableError) {
    return error;
  }
  const message = error instanceof Error ? error.message : 'Object storage is unavailable';
  return new StorageUnavailableError(message);
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) {
    return undefined;
  }
  const metadata = (error as { $metadata?: { httpStatusCode?: number } }).$metadata;
  return metadata?.httpStatusCode;
}

function nameOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return undefined;
  }
  const name = (error as { name?: unknown }).name;
  return typeof name === 'string' ? name : undefined;
}

function isMissingObject(error: unknown): boolean {
  const name = nameOf(error);
  return statusOf(error) === 404 || name === 'NotFound' || name === 'NoSuchKey';
}

function isMissingBucket(error: unknown): boolean {
  const name = nameOf(error);
  return statusOf(error) === 404 || name === 'NotFound' || name === 'NoSuchBucket';
}

function isBucketAlreadyExists(error: unknown): boolean {
  const name = nameOf(error);
  return name === 'BucketAlreadyOwnedByYou' || name === 'BucketAlreadyExists';
}
