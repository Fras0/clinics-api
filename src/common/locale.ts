export type Locale = 'en' | 'ar';

interface LocaleRequestLike {
  headers?: Record<string, string | string[] | undefined>;
}

/**
 * Per-request locale resolution (FR-018): `x-custom-lang` first, then standard
 * `Accept-Language`; anything missing, malformed, or unsupported falls back to
 * English WITHOUT rejecting the request (US3-6).
 */
export function resolveRequestLocale(req: LocaleRequestLike): Locale {
  const headers = req.headers ?? {};
  const custom = headers['x-custom-lang'];
  const accept = headers['accept-language'];
  const raw = Array.isArray(custom)
    ? custom[0]
    : (custom ?? (Array.isArray(accept) ? accept[0] : accept));
  if (typeof raw !== 'string' || raw.length === 0) {
    return 'en';
  }
  const primary = raw.split(',')[0]?.trim().toLowerCase() ?? '';
  return primary.startsWith('ar') ? 'ar' : 'en';
}
