export type CleanedDisplayName = { readonly ok: true; readonly value: string } | { readonly ok: false };

const CONTROL_CHARACTERS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}-${String.fromCharCode(159)}]`,
  'g',
);
const MAX_DISPLAY_NAME_LENGTH = 255;

/**
 * Strips folder separators and control characters. Does not invent a replacement
 * when the remainder is empty or longer than 255 characters.
 */
export function cleanDisplayName(raw: string): CleanedDisplayName {
  const normalized = raw.replace(/\\/g, '/');
  const segments = normalized.split('/');
  const base = segments.length > 0 ? (segments[segments.length - 1] ?? '') : '';
  const stripped = base.replace(CONTROL_CHARACTERS, '').trim();
  if (stripped.length === 0 || stripped.length > MAX_DISPLAY_NAME_LENGTH) {
    return { ok: false };
  }
  return { ok: true, value: stripped };
}
