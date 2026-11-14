import { INestApplication } from '@nestjs/common';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';

import type { StartedRustfsInfra } from '../../setup/containers';

export function bodyText(body: { message?: unknown }): string {
  if (Array.isArray(body.message)) {
    return body.message.join('\n');
  }
  return typeof body.message === 'string' ? body.message : '';
}

export function rustfsClient(rustfs: StartedRustfsInfra): S3Client {
  return new S3Client({
    region: 'us-east-1',
    endpoint: rustfs.getEndpoint(),
    forcePathStyle: true,
    credentials: {
      accessKeyId: rustfs.getAccessKey(),
      secretAccessKey: rustfs.getSecretKey(),
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export async function putSigned(
  uploadUrl: string,
  headers: Record<string, string>,
  bytes: Buffer,
): Promise<Response> {
  return fetch(uploadUrl, { method: 'PUT', headers, body: new Uint8Array(bytes) });
}

export async function authorizeUpload(
  app: INestApplication,
  token: string,
  input: {
    patientId: string;
    category: 'RADIOLOGY' | 'LAB_TEST';
    mimeType: string;
    displayName: string;
    bytes: Buffer;
  },
): Promise<{ storageKey: string; uploadUrl: string; headers: Record<string, string>; displayName: string; expiresAt: string }> {
  const response = await request(app.getHttpServer())
    .post('/api/v1/storage/upload-permissions')
    .set('Authorization', `Bearer ${token}`)
    .send({
      patientId: input.patientId,
      category: input.category,
      mimeType: input.mimeType,
      sizeBytes: input.bytes.length,
      displayName: input.displayName,
    })
    .expect(201);
  const headers = response.body.headers as Record<string, string>;
  const put = await putSigned(response.body.uploadUrl as string, headers, input.bytes);
  expect(put.ok).toBe(true);
  await request(app.getHttpServer())
    .post('/api/v1/storage/files/confirm')
    .set('Authorization', `Bearer ${token}`)
    .send({ storageKey: response.body.storageKey })
    .expect(200);
  return {
    storageKey: response.body.storageKey as string,
    uploadUrl: response.body.uploadUrl as string,
    headers,
    displayName: response.body.displayName as string,
    expiresAt: response.body.expiresAt as string,
  };
}

export async function objectExists(
  client: S3Client,
  bucket: string,
  key: string,
): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch {
    return false;
  }
}

export async function putRawObject(
  client: S3Client,
  bucket: string,
  key: string,
  bytes: Buffer,
  mimeType: string,
): Promise<void> {
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: bytes,
      ContentType: mimeType,
      ContentLength: bytes.length,
    }),
  );
}
