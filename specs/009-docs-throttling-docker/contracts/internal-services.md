# Contract: Internal Services

**Feature**: `009-docs-throttling-docker`

Pure files import neither Nest nor Prisma. HTTP shapes are in the sibling contracts.

## `rate-limit.classify.ts`

`classifyRequest(method: string, path: string): 'skip' | 'catalog' | 'credential' | 'clinic'`

Uses the rules in [rate-limit-http.md](./rate-limit-http.md). Query strings are ignored. Path matching is exact for credential routes and prefix-based for catalog routes.

## `client-address.ts`

| Function | Behavior |
|---|---|
| `normalizeClientAddress(ip: string): string` | Strip IPv6-mapped IPv4 (`:ffff:127.0.0.1` → `127.0.0.1`). Empty input becomes `unknown` |
| Trust | The middleware passes `req.ip` after optional `trust proxy`. This helper does not read headers |

## `rate-limit.service.ts`

`consume(bucket: 'clinic' | 'credential' | 'catalog', client: string, nowMs: number): Promise<ConsumeResult>`

```text
ConsumeResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number }
```

Throws `CacheStoreUnavailableError` (existing Redis error) when the script cannot run. The middleware maps that failure by bucket: credential → 503; clinic and catalog → allow.

`consumeCredentialAttempt(client, nowMs)` checks clinic then credential, records both only when both allow, and if either refuses returns the longer wait.

## `configure-http-app.ts`

Applies, in order: optional trust proxy, global prefix `api/v1` excluding `health`, catalog mount or catalog-off handler. Used by `main.ts` and the integration helper.

## Catalog setup

When enabled, `SwaggerModule.setup('api/docs', ...)` with bearer auth and `persistAuthorization`. When disabled, the off handler from [catalog-http.md](./catalog-http.md).
