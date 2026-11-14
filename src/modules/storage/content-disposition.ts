/**
 * RFC 6266 header with an ASCII `filename` fallback and an RFC 5987 UTF-8 `filename*`
 * so labels in any language, including Arabic, survive the download.
 */
export function contentDisposition(displayName: string): string {
  const ascii = Array.from(displayName, (character) => {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code > 0x7e || character === '"' || character === '\\') {
      return '_';
    }
    return character;
  }).join('');
  const encoded = encodeURIComponent(displayName).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
