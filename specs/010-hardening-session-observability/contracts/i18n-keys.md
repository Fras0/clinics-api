# Contract: i18n Keys

**Feature**: `010-hardening-session-observability`

This feature reuses existing keys. No new user-facing refusal is required if implementation stays on these keys.

| Key | When |
|---|---|
| `auth.access_invalid` | Protected request refused: revoked, suspended, missing user, role mismatch, cutoff, bad signature |
| `auth.renewal_invalid` | Renew refused after sign-out, suspension, cutoff, or any existing renewal failure |
| `auth.forbidden` | Non-admin audit listing |
| `storage.upload_mismatch` | Confirm or attach when type, size, or leading bytes do not match |
| existing storage not-found | Untreated doctor upload, confirm, attach, or chart create |
| `docs.unavailable` | Catalog requested while off |
| existing pagination validation keys | Audit list `page` / `pageSize` |

If a new key is unavoidable, it must exist in both `src/i18n/en` and `src/i18n/ar`. `test/unit/i18n-parity.spec.ts` remains the gate. Client messages stay generic: suspension, sign-out, and other auth failures are not distinguished.
