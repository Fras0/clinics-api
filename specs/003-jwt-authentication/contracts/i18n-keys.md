# Contract: i18n Message Keys — Auth Additions

Feature: `003-jwt-authentication` | Date: 2026-08-24

Every key below MUST exist in BOTH `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`; the existing `i18n-parity.spec.ts` gate fails the build otherwise (constitution V). Validation-field messages live in `validation.json` the same way.

## errors.json → new `auth` namespace

| Key | English text | Arabic text |
|-----|--------------|-------------|
| `auth.invalid_credentials` | Invalid email or password | البريد الإلكتروني أو كلمة المرور غير صحيحة |
| `auth.renewal_invalid` | Your session could not be renewed. Please sign in again | تعذّر تجديد جلستك. يرجى تسجيل الدخول مرة أخرى |
| `auth.access_invalid` | Your session is invalid or has expired. Please sign in again | جلستك غير صالحة أو منتهية. يرجى تسجيل الدخول مرة أخرى |
| `auth.replay_detected` | *(server log only — never returned to clients)* Session lineage revoked due to renewal credential replay | — (log-only; no client surface, no AR requirement) |

Reused unchanged from 002: `users.email_taken` (duplicate registration), `users.account_suspended` (server-side logging context only).

## validation.json additions

| Key | English | Arabic |
|-----|---------|--------|
| `validation.fullName.required` | Full name is required | الاسم الكامل مطلوب |
| `validation.phone.required` | Phone number is required | رقم الهاتف مطلوب |
| `validation.password.minLength` | Password must be at least 8 characters long | يجب أن تتكون كلمة المرور من 8 أحرف على الأقل |
| `validation.password.required` | Password is required | كلمة المرور مطلوبة |
| `validation.renewalToken.required` | Renewal token is required | رمز التجديد مطلوب |

Existing keys reused: `validation.email.invalid`. DTO constraints reference these keys as class-validator constraint messages so the global pipe localizes per request locale.

## Parity rule

For each key: EN and AR must both exist with non-empty strings. `auth.replay_detected` is exempt from the AR column only because it is log-only; it still exists in both files for parity-gate simplicity.
