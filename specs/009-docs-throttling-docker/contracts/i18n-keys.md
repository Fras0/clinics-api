# Contract: i18n Keys

**Feature**: `009-docs-throttling-docker`

Every new user-facing string is a key in both `src/i18n/en/errors.json` and `src/i18n/ar/errors.json`. `test/unit/i18n-parity.spec.ts` fails the build if a key is missing on either side. No English or Arabic literal is written from middleware.

Catalog UI chrome may stay in the language Swagger UI ships with. Live errors from tried calls remain bilingual.

## `errors`

| Key | When | English |
|---|---|---|
| `rateLimit.exceeded` | Any bucket is exhausted | Too many requests. Try again in {retryAfterSeconds} seconds. |
| `rateLimit.unavailable` | Redis cannot count a credential attempt | Sign-in is temporarily unavailable. Please try again shortly. |
| `docs.unavailable` | Catalog requested while `API_DOCS_ENABLED=false` | API documentation is not available. |

Domain errors use these keys without the `errors.` prefix. The filter adds it. `rateLimit.exceeded` interpolates `retryAfterSeconds`.

Arabic copy is required at implementation time and must pass the parity gate. This contract does not freeze the Arabic wording beyond meaning.
