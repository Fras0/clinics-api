const JPEG = Uint8Array.from([0xff, 0xd8, 0xff]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46]);

function startsWith(prefix: Uint8Array, signature: Uint8Array): boolean {
  if (prefix.length < signature.length) {
    return false;
  }
  for (let index = 0; index < signature.length; index += 1) {
    if (prefix[index] !== signature[index]) {
      return false;
    }
  }
  return true;
}

/** True when the leading bytes match the declared JPEG, PNG, or PDF type. */
export function matchesDeclaredType(prefix: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') {
    return startsWith(prefix, JPEG);
  }
  if (mimeType === 'image/png') {
    return startsWith(prefix, PNG);
  }
  if (mimeType === 'application/pdf') {
    return startsWith(prefix, PDF);
  }
  return false;
}
