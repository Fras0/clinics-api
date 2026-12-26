# Contract: i18n Keys

**Feature**: `008-dashboards-analytics`

Every new user-facing string is a key in both `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`, or in both `validation.json` files. `test/unit/i18n-parity.spec.ts` fails the build if a key is missing on either side. No English or Arabic literal is thrown from a service.

Existing key reused, not duplicated: `auth.forbidden` (wrong role on either route).

## `errors.dashboards`

| Key | When | English |
|---|---|---|
| `dashboards.range_inverted` | `endDate` is before `startDate` | The end date must be on or after the start date. |
| `dashboards.range_too_long` | Inclusive length is more than 366 days | The date range must be 366 days or fewer. |
| `dashboards.clinic_not_found` | `clinicId` matches no clinic | Clinic not found. |

Domain errors use these keys without the `errors.` prefix. The filter adds it.

## `validation.dashboards`

DTO constraint messages are the catalog key, translated by `I18nValidationPipe` (no `errors.` prefix).

| Key | When |
|---|---|
| `validation.dashboards.date` | Doctor `date` is present and is not a real `YYYY-MM-DD` |
| `validation.dashboards.start_date` | `startDate` is missing or not a real `YYYY-MM-DD` |
| `validation.dashboards.end_date` | `endDate` is missing or not a real `YYYY-MM-DD` |
| `validation.dashboards.clinic_id` | `clinicId` is present and is not a UUID |
| `validation.dashboards.force_refresh` | `forceRefresh` is present and is not `true` or `false` |

Unknown query properties are rejected by `forbidNonWhitelisted` with the pipe's existing unknown-property key. This feature does not add a new key for that case.
