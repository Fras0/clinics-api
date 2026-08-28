# Contract: i18n Message Keys

**Feature**: `006-clinical-records-followups`

Every user-facing message introduced by this feature is a key resolved through `nestjs-i18n` in both English and Arabic (Constitution V, FR-032, SC-010). No hardcoded strings.

The existing `test/unit/i18n-parity.spec.ts` fails the build on any key present in one locale and missing from the other, so parity needs no new test infrastructure — but every key below must be added to **all four** catalog files:

- `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`
- `src/i18n/en/validation.json` and `src/i18n/ar/validation.json`

Domain errors are referenced by an error class's `i18nKey` (e.g. `medicalRecords.not_found`) and resolved by `HttpExceptionFilter` as `errors.medicalRecords.not_found`. Validation keys are referenced directly in DTO decorator `message` options.

---

## `errors.medicalRecords.*`

| Key | HTTP | Category | Requirement |
|---|---|---|---|
| `not_found` | 404 | `NOT_FOUND` | FR-012 non-disclosure for records |
| `appointment_not_found` | 404 | `NOT_FOUND` | Visit not visible to the caller |
| `visit_not_recordable` | 409 | `CONFLICT` | FR-002 — appointment is scheduled, cancelled, or no-show |
| `already_recorded` | 409 | `CONFLICT` | FR-003 — one record per visit |
| `creation_deadline_passed` | 409 | `CONFLICT` | FR-002a — past 72 h with no grant |
| `amendment_window_closed` | 409 | `CONFLICT` | FR-006 — points the caller at the addendum route |
| `late_entry_grant_exists` | 409 | `CONFLICT` | Grant already issued |
| `late_entry_not_required` | 400 | `VALIDATION_ERROR` | Still inside the deadline |
| `history_not_found` | 404 | `NOT_FOUND` | FR-012 non-disclosure for history |

## `errors.prescriptions.*`

| Key | HTTP | Category | Requirement |
|---|---|---|---|
| `not_found` | 404 | `NOT_FOUND` | FR-019 non-disclosure |
| `record_not_found` | 404 | `NOT_FOUND` | Target record not visible |
| `already_cancelled` | 409 | `CONFLICT` | FR-020 |

## `errors.followUps.*`

| Key | HTTP | Category | Requirement |
|---|---|---|---|
| `not_found` | 404 | `NOT_FOUND` | Non-disclosure |
| `record_not_found` | 404 | `NOT_FOUND` | Originating visit not visible |
| `already_open` | 409 | `CONFLICT` | FR-024 — one open follow-up per visit |
| `invalid_transition` | 409 | `CONFLICT` | FR-025 |
| `appointment_patient_mismatch` | 400 | `VALIDATION_ERROR` | FR-028 |
| `appointment_already_linked` | 409 | `CONFLICT` | An appointment satisfies at most one follow-up |
| `substitution_reason_required` | 400 | `VALIDATION_ERROR` | FR-028b |
| `patient_substitution_forbidden` | 403 | `FORBIDDEN` | FR-028b — patients may not substitute doctors |

## `errors.clinicalAudit.*`

| Key | HTTP | Category | Requirement |
|---|---|---|---|
| `unavailable` | 503 | `SERVICE_UNAVAILABLE` | Decision 5 — fail closed rather than serve an unlogged clinical read |

The `SERVICE_UNAVAILABLE` category already exists in `HttpExceptionFilter`, introduced by Phase 2's `BookingUnavailableError`, so no filter change is needed.

---

## `validation.medicalRecords.*`

| Key | Applies to |
|---|---|
| `chief_complaint_required` | FR-001 — the one mandatory clinical field |
| `chief_complaint_too_long` | 500-character bound |
| `diagnosis_too_long` | 2000-character bound |
| `amendment_empty` | A `PATCH` with no changed fields |
| `addendum_body_required` | FR-007a |
| `late_entry_reason_required` | FR-002a grant |

## `validation.vitals.*`

| Key | Applies to |
|---|---|
| `out_of_range` | FR-005a — parameterized with the measurement name and its bounds |
| `not_a_number` | Non-numeric measurement |
| `blood_pressure_inverted` | Systolic must exceed diastolic |

A single parameterized `out_of_range` key is used for all eight measurements rather than eight near-identical keys, because the measurement name and bounds are interpolated from the shared `vital-ranges.ts` table. This keeps the catalogs small and guarantees the message always agrees with the constraint actually enforced.

## `validation.prescriptions.*`

| Key | Applies to |
|---|---|
| `items_required` | FR-017 — at least one medication item |
| `medication_name_required` | FR-016 |
| `dosage_required` | FR-016 |
| `frequency_required` | FR-016 |
| `duration_days_positive` | FR-016 — positive whole days |
| `cancellation_reason_required` | FR-020 |

## `validation.followUps.*`

| Key | Applies to |
|---|---|
| `timeframe_days_positive` | FR-023 |
| `timeframe_beyond_horizon` | FR-023 — beyond the booking horizon |
| `reason_required` | FR-022 |
| `dismissal_reason_required` | FR-030 |

---

## Arabic translation notes

Two things need care beyond literal translation, both of which have bitten multilingual clinical systems before:

**Numeric interpolation.** The `validation.vitals.out_of_range` message interpolates bounds. Arabic locales may render digits as Eastern Arabic numerals depending on the formatter; the catalog should keep interpolation to plain `{value}` placeholders and let the existing formatter decide, exactly as the Phase 2 pagination messages do.

**Clinical terminology.** `chief complaint`, `diagnosis`, `addendum`, and `follow-up` are terms of art. The Arabic catalog should use the standard medical-record vocabulary rather than a literal gloss, and the same term must be used consistently across every key that mentions it — a diagnosis called one thing in a validation message and another in a conflict message reads as two different concepts to a bilingual user.

Roughly 25 error keys and 20 validation keys, in both locales.
