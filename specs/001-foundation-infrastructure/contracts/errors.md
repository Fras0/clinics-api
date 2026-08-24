# Contract: Uniform Error Envelope

**Scope**: Phase 0 | **Source**: [spec.md](../spec.md) FR-016–FR-021; PLAN.md SPEC-003 | **Data model**: [data-model.md](../data-model.md#entity-errorresponse)

## Envelope

Every client-facing failure — boundary validation failure, known business exception, unknown route, unparseable body, unexpected internal fault — returns exactly this shape:

```json
{
  "statusCode": 400,
  "message": "Localized error message here",
  "error": "VALIDATION_ERROR",
  "timestamp": "2026-08-24T10:00:00.000Z",
  "path": "/api/v1/auth/login"
}
```

| Field | Type | Rules |
|---|---|---|
| `statusCode` | number | Mirrors the HTTP status code |
| `message` | string | Human-readable, localized per request language preference |
| `error` | string | Category label (see taxonomy below) |
| `timestamp` | string | ISO-8601 UTC |
| `path` | string | Request path that produced the failure |

No stack traces, engine errors, or other internal diagnostics may appear in any field (FR-021). Unexpected internal faults return a generic localized message; details are logged server-side only.

## Error category taxonomy (Phase 0)

| Category | HTTP status | Trigger |
|---|---|---|
| `VALIDATION_ERROR` | 400 | DTO validation failure or unparseable request body (rejected before business logic) |
| `NOT_FOUND` | 404 | Unknown route |
| `INTERNAL_SERVER_ERROR` | 500 | Unexpected fault during processing |

The category set is extensible in later phases; every new category must exist in both locale catalogs (parity gate).

## Localization behavior

- Language resolved per request from `x-custom-lang`, falling back to standard `Accept-Language`; default English.
- `Accept-Language: ar` ⇒ **every** message, including each field-level validation entry, is Arabic.
- Unsupported/malformed locale tags ⇒ English fallback; request is never rejected due to locale parsing.
- If an error occurs while producing an error response (e.g., missing translation key), a minimal English fallback envelope is still emitted; missing keys fail the build/test gate and never surface as raw keys in production traffic.

## Examples

### 400 — field-level validation failure (Arabic requested)

Request:

```text
POST /api/v1/example
Accept-Language: ar
Content-Type: application/json

{ "email": "not-an-email", "age": -1 }
```

Response:

```json
{
  "statusCode": 400,
  "message": ["البريد الإلكتروني غير صالح", "العمر يجب أن يكون رقمًا موجبًا"],
  "error": "VALIDATION_ERROR",
  "timestamp": "2026-08-24T10:00:00.000Z",
  "path": "/api/v1/example"
}
```

(`message` is a localized string for single-message categories and an array of localized strings for field-level validation entries; both forms are part of this contract.)

Identical request with English preference returns fully corresponding English messages with zero untranslated fragments (SC-005).

### 400 — unparseable body

```json
{
  "statusCode": 400,
  "message": "Localize(fallback.errors.unparseableBody)",
  "error": "VALIDATION_ERROR",
  "timestamp": "2026-08-24T10:00:01.000Z",
  "path": "/api/v1/example"
}
```

### 404 — unknown route

```json
{
  "statusCode": 404,
  "message": "Localize(fallback.errors.notFound)",
  "error": "NOT_FOUND",
  "timestamp": "2026-08-24T10:00:02.000Z",
  "path": "/api/v1/does-not-exist"
}
```

### 500 — unexpected internal fault

```json
{
  "statusCode": 500,
  "message": "Localize(fallback.errors.internal)",
  "error": "INTERNAL_SERVER_ERROR",
  "timestamp": "2026-08-24T10:00:03.000Z",
  "path": "/api/v1/example"
}
```

(Values shown as `Localize(...)` are placeholders for catalog-resolved text; concrete keys are fixed during implementation under `src/i18n/{en,ar}/errors.json`. The envelope fields, statuses, categories, localization rules, and no-leak guarantees are the binding parts of this contract.)

## Acceptance test hooks

| Spec reference | Assertion |
|---|---|
| US3-1 / FR-020 | Invalid input rejected at boundary with envelope + localized field messages |
| US3-2 | `ar` vs default ⇒ fully corresponding messages per language |
| US3-3 | Unknown route uses same envelope + localized generic message |
| US3-4 / FR-021 | Internal faults: generic localized message, zero internal detail leakage |
| US3-5 | Unparseable body rejected with envelope + localized message |
| US3-6 | Unsupported locale falls back to English, request not rejected |
| SC-005 | 100% of tested error scenarios use the envelope; en/ar parity of fragments |
