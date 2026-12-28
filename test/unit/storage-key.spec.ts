import { buildStorageKey, extensionForMime, parseStorageKey } from '../../src/modules/storage/storage-key';

const tenantId = '3A2B1C0D-4E5F-4A6B-8C7D-9E0F1A2B3C4D';
const patientId = '6F1E7C2A-1B2C-4D3E-8F90-A1B2C3D4E5F6';
const fileId = '9C0B1A22-3D4E-4F5A-B6C7-D8E9F0A1B2C3';

describe('storage-key', () => {
  describe('extensionForMime', () => {
    it('maps the three allowed MIME types and ignores the display name', () => {
      expect(extensionForMime('image/jpeg')).toBe('jpg');
      expect(extensionForMime('image/png')).toBe('png');
      expect(extensionForMime('application/pdf')).toBe('pdf');
      expect(extensionForMime('image/gif')).toBeUndefined();
    });
  });

  describe('buildStorageKey', () => {
    it('builds a lowercase tenant-prefixed key from the MIME, never from a display name', () => {
      const key = buildStorageKey({
        tenantId,
        category: 'radiology',
        patientId,
        fileId,
        mimeType: 'image/jpeg',
      });
      expect(key).toBe(
        '3a2b1c0d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/radiology/6f1e7c2a-1b2c-4d3e-8f90-a1b2c3d4e5f6/9c0b1a22-3d4e-4f5a-b6c7-d8e9f0a1b2c3.jpg',
      );
    });

    it('uses the tenant prefix, lab_test category, and the pdf extension', () => {
      const key = buildStorageKey({
        tenantId: tenantId.toLowerCase(),
        category: 'lab_test',
        patientId: patientId.toLowerCase(),
        fileId: fileId.toLowerCase(),
        mimeType: 'application/pdf',
      });
      expect(key.startsWith(`${tenantId.toLowerCase()}/lab_test/`)).toBe(true);
      expect(key.endsWith('.pdf')).toBe(true);
    });

    it('mints a new file id on every build that omits one', () => {
      const first = buildStorageKey({
        tenantId: tenantId.toLowerCase(),
        category: 'radiology',
        patientId: patientId.toLowerCase(),
        mimeType: 'image/png',
      });
      const second = buildStorageKey({
        tenantId: tenantId.toLowerCase(),
        category: 'radiology',
        patientId: patientId.toLowerCase(),
        mimeType: 'image/png',
      });
      expect(first).not.toBe(second);
      expect(parseStorageKey(first).ok).toBe(true);
      expect(parseStorageKey(second).ok).toBe(true);
    });
  });

  describe('parseStorageKey', () => {
    it('returns the structured parts of a valid tenant-prefixed key', () => {
      const key = buildStorageKey({
        tenantId: tenantId.toLowerCase(),
        category: 'radiology',
        patientId: patientId.toLowerCase(),
        fileId: fileId.toLowerCase(),
        mimeType: 'image/jpeg',
      });
      const parsed = parseStorageKey(key);
      expect(parsed).toEqual({
        ok: true,
        tenantId: tenantId.toLowerCase(),
        category: 'radiology',
        patientId: patientId.toLowerCase(),
        fileId: fileId.toLowerCase(),
        ext: 'jpg',
      });
    });

    it('rejects a legacy key without a tenant UUID prefix', () => {
      const parsed = parseStorageKey(
        `radiology/${patientId.toLowerCase()}/${fileId.toLowerCase()}.jpg`,
      );
      expect(parsed.ok).toBe(false);
    });

    it('rejects a key with a non-UUID tenant prefix', () => {
      const parsed = parseStorageKey(
        `not-a-uuid/radiology/${patientId.toLowerCase()}/${fileId.toLowerCase()}.jpg`,
      );
      expect(parsed.ok).toBe(false);
    });

    it('rejects a key with an uppercase tenant UUID prefix', () => {
      const parsed = parseStorageKey(
        `${tenantId}/radiology/${patientId.toLowerCase()}/${fileId.toLowerCase()}.jpg`,
      );
      expect(parsed.ok).toBe(false);
    });

    it('returns an invalid result for a malformed key', () => {
      const parsed = parseStorageKey(`${tenantId.toLowerCase()}/radiology/not-a-uuid/file.JPG`);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) {
        throw new Error('malformed key must not be treated as valid');
      }
    });
  });
});
