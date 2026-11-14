# Contract: i18n Keys

**Feature**: `007-radiology-diagnostic-diagrams`

Every new user-facing string is a key in both `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`, or in both `validation.json` files. `test/unit/i18n-parity.spec.ts` fails the build if a key is missing on either side. No English or Arabic literal is thrown from a service.

Existing keys reused, not duplicated: `auth.forbidden`, `validation.pagination.page_min`, `validation.pagination.page_size_min`, `validation.pagination.page_size_max`.

## `errors.storage`

| Key | When |
|---|---|
| `storage.invalid_mime_type` | MIME outside JPEG, PNG, and PDF |
| `storage.file_too_large` | `sizeBytes` above the configured maximum |
| `storage.display_name_invalid` | Empty after cleaning, or longer than 255 |
| `storage.invalid_key` | Key does not match the grammar |
| `storage.object_not_found` | Missing object, unknown patient, or caller out of scope. One key on purpose |
| `storage.upload_mismatch` | Object MIME or size differs from what was authorized or declared |
| `storage.unavailable` | RustFS cannot be reached, including while signing a download |

## `errors.radiology`

| Key | When |
|---|---|
| `radiology.not_found` | Patient or record is not visible |
| `radiology.wrong_file` | Key is not a radiology object for this patient |
| `radiology.already_attached` | Unique `storageKey` conflict |

## `errors.diagrams`

| Key | When |
|---|---|
| `diagrams.not_found` | Patient or chart list is not visible |
| `diagrams.invalid_dataset` | Cross-field dataset rule failed (duplicate instant or label, point after `recordedAt`, future `recordedAt`, short radar, empty series, inverted band, over the point cap) |
| `diagrams.band_not_allowed` | A series-level band was sent on a bar or radar chart |

Field-level class-validator messages stay on `validation.radiology.*` and `validation.diagrams.*` (required uuid, scan type enum, body-part length, impression length, test-name length, unit length, item label length). Those keys are listed next to the DTO that uses them when the DTO is written, and both locales gain them in the same change.

## Audit resource values

Not translated. Stored as `RADIOLOGY_RECORD` and `DIAGNOSTIC_DIAGRAM`.
