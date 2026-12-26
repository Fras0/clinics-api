# Contract: Interactive Catalog HTTP

**Feature**: `009-docs-throttling-docker` | Catalog paths are unversioned. Business routes remain under `/api/v1`.

The catalog is public. It does not grant access. Trying a protected operation without a valid bearer credential still receives the existing `401`. Guards do not run for the UI assets themselves.

## When `API_DOCS_ENABLED=true` (default)

| Method | Path | Result |
|---|---|---|
| `GET` | `/api/docs` | Interactive catalog UI |
| `GET` | `/api/docs-json` | OpenAPI document |
| `GET` | `/api/docs-yaml` | OpenAPI document, YAML |

The document MUST include:

- `GET /health`
- Every live `/api/v1/...` operation
- Demo routes only when those routes are mounted
- Bearer security on protected operations
- The standard error envelope, including localized messages and `Accept-Language` / `x-custom-lang`

The document MUST NOT include JWT secrets, storage credentials, or database URLs.

A reader attaches a session credential in the UI as `Authorization: Bearer <access token>`. Trial calls are ordinary clinic operations and count toward the clinic and, when applicable, credential allowances ([rate-limit-http.md](./rate-limit-http.md)).

Catalog UI and document requests count toward the catalog allowance only.

## When `API_DOCS_ENABLED=false`

| Method | Path | Status | Message key |
|---|---|---|---|
| `GET` | `/api/docs`, `/api/docs-json`, `/api/docs-yaml`, `/api/docs/*` | `404` | `docs.unavailable` |

Every non-catalog operation continues unchanged.

## Completeness

The set of path+method pairs in `/api/docs-json` MUST equal the set of live Nest routes. Catalog UI routes themselves are not Nest business operations and are not required to appear as API operations.
