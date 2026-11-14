import { contentDisposition } from '../../src/modules/storage/content-disposition';
import { cleanDisplayName } from '../../src/modules/storage/display-name';

describe('cleanDisplayName', () => {
  it('strips folder separators and keeps the file label', () => {
    expect(cleanDisplayName('scans/right-knee.jpg')).toEqual({
      ok: true,
      value: 'right-knee.jpg',
    });
    expect(cleanDisplayName('scans\\right-knee.jpg')).toEqual({
      ok: true,
      value: 'right-knee.jpg',
    });
  });

  it('strips control characters', () => {
    expect(cleanDisplayName('knee\u0000x.jpg')).toEqual({ ok: true, value: 'kneex.jpg' });
  });

  it('rejects a name that is empty after cleaning', () => {
    expect(cleanDisplayName('   ')).toEqual({ ok: false });
    expect(cleanDisplayName('folder/')).toEqual({ ok: false });
    expect(cleanDisplayName('\u0000\u0007')).toEqual({ ok: false });
  });

  it('rejects a name longer than 255 characters and does not invent one', () => {
    const tooLong = `${'a'.repeat(256)}.jpg`;
    expect(cleanDisplayName(tooLong)).toEqual({ ok: false });
    expect(cleanDisplayName('')).toEqual({ ok: false });
  });
});

describe('contentDisposition', () => {
  it('carries an ASCII filename fallback and an RFC 5987 UTF-8 filename*', () => {
    const arabic = 'أشعة الركبة.png';
    const header = contentDisposition(arabic);
    expect(header).toContain('filename="');
    expect(header).toContain("filename*=UTF-8''");
    const encoded = header.split("filename*=UTF-8''")[1];
    expect(encoded).toBeDefined();
    expect(decodeURIComponent(encoded ?? '')).toBe(arabic);
    expect(header).not.toContain(arabic);
  });
});
