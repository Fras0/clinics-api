/**
 * Normalize the address Express already resolved onto `req.ip`.
 * Does not read headers. Empty input becomes `unknown`.
 */
export function normalizeClientAddress(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.length === 0) {
    return 'unknown';
  }
  const mapped = trimmed.match(/^(?:::ffff:|:ffff:)(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped?.[1]) {
    return mapped[1];
  }
  return trimmed;
}
