# Contract: i18n Keys

Feature: `004-rbac-token-revocation` | Date: 2026-08-25

New message keys for this feature. All keys MUST exist in BOTH
`src/i18n/en/errors.json` and `src/i18n/ar/errors.json`; parity is enforced by
`test/unit/i18n-parity.spec.ts` (build gate, Constitution V).

## Added under `auth`

| Key | EN | AR |
|-----|----|----|
| `errors.auth.forbidden` | You do not have permission to perform this action | لا تملك الإذن للقيام بهذا الإجراء |

## Unchanged (referenced by this feature — listed to pin uniformity)

| Key | Used by | Rule |
|-----|---------|------|
| `errors.auth.access_invalid` | every 401 from the enforcement pipeline: missing, malformed, expired, tampered, REVOKED credential, and revocation-store-unavailable fail-closed | MUST stay identical across all causes — no revocation-specific wording may appear client-side |
| `errors.auth.invalid_credentials` / `renewal_invalid` / `replay_detected` | 003 flows | untouched |

## Prohibited

- No key may enumerate required roles or hint at resource existence (FR-010).
- No new success-message keys: `POST /auth/signout` returns the machine flag
  `{ "signedOut": true }`; localization scope for this feature is rejection messaging only.

## Filter taxonomy addition

`FORBIDDEN` joins `ErrorCategory` and `CATEGORY_VALUES` in
`src/common/filters/http-exception.filter.ts`, with fallback text
"You do not have permission to perform this action" mirroring the EN resource entry.
