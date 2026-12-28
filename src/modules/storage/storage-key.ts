import { randomUUID } from 'node:crypto';

export type StorageCategory = 'radiology' | 'lab_test';
export type StorageExtension = 'jpg' | 'png' | 'pdf';
export type StorageMimeType = 'image/jpeg' | 'image/png' | 'application/pdf';

const MIME_TO_EXTENSION = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
} as const satisfies Record<StorageMimeType, StorageExtension>;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_PATTERN = new RegExp(`^(${UUID})/(radiology|lab_test)/(${UUID})/(${UUID})\\.(jpg|png|pdf)$`);

export type ParsedStorageKey =
  | {
      readonly ok: true;
      readonly tenantId: string;
      readonly category: StorageCategory;
      readonly patientId: string;
      readonly fileId: string;
      readonly ext: StorageExtension;
    }
  | { readonly ok: false };

export function extensionForMime(mimeType: string): StorageExtension | undefined {
  if (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'application/pdf') {
    return MIME_TO_EXTENSION[mimeType];
  }
  return undefined;
}

export function mimeForExtension(ext: StorageExtension): StorageMimeType {
  switch (ext) {
    case 'jpg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'pdf':
      return 'application/pdf';
  }
}

export function buildStorageKey(input: {
  readonly tenantId: string;
  readonly category: StorageCategory;
  readonly patientId: string;
  readonly fileId?: string;
  readonly mimeType: string;
}): string {
  const ext = extensionForMime(input.mimeType);
  if (ext === undefined) {
    throw new Error(`Unsupported MIME type: ${input.mimeType}`);
  }
  const fileId = (input.fileId ?? randomUUID()).toLowerCase();
  return `${input.tenantId.toLowerCase()}/${input.category}/${input.patientId.toLowerCase()}/${fileId}.${ext}`;
}

export function parseStorageKey(key: string): ParsedStorageKey {
  const match = KEY_PATTERN.exec(key);
  if (match === null) {
    return { ok: false };
  }
  const tenantId = match[1];
  const category = match[2];
  const patientId = match[3];
  const fileId = match[4];
  const ext = match[5];
  if (
    tenantId === undefined ||
    (category !== 'radiology' && category !== 'lab_test') ||
    patientId === undefined ||
    fileId === undefined ||
    (ext !== 'jpg' && ext !== 'png' && ext !== 'pdf')
  ) {
    return { ok: false };
  }
  return { ok: true, tenantId, category, patientId, fileId, ext };
}
