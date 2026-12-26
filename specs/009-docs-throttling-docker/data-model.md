# Data Model: API Catalog, Request Limits & Production Deployment

**Feature**: `009-docs-throttling-docker` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)

No new Prisma model, enum, or migration. The catalog is generated from live routes. Request allowances are Redis sliding-window logs. The production package is deployment topology, not a stored business entity. HTTP shapes are in [contracts/](./contracts/).

## Generated catalog (not stored)

The OpenAPI document is built from the running Nest application. It is not written to PostgreSQL.

| Field | Rule |
|---|---|
| Paths | Every live Nest route, including `/health` and, outside production, demo routes |
| Security | Bearer JWT on routes that are not `@Public()` |
| Request schemas | Existing DTO validation metadata, via the swagger plugin |
| Errors | Standard envelope, including `RATE_LIMITED` |
| Secrets | None. No JWT secrets, storage keys, or database URLs |

When `API_DOCS_ENABLED` is false, the document and UI are not served.

## Redis sliding-window log

One sorted set per bucket and client address. Member is a unique hit id. Score is the hit time in milliseconds.

| Key | Limit default | Window |
|---|---|---|
| `rl:clinic:{client}` | `RATE_LIMIT_CLINIC_MAX` 100 | rolling 60 seconds |
| `rl:cred:{client}` | `RATE_LIMIT_CREDENTIAL_MAX` 5 | rolling 60 seconds |
| `rl:docs:{client}` | `RATE_LIMIT_DOCS_MAX` 300 | rolling 60 seconds |

Rules:

- Drop scores `<= now - 60000` before counting.
- If the count is already at the limit, do not add a hit. Return `retryAfterSeconds = max(1, ceil((oldestScore + 60000 - now) / 1000))`.
- If the count is under the limit, add the hit and refresh key expiry to 60 seconds.
- A credential attempt must pass both `rl:clinic` and `rl:cred`. If both would refuse, the wait is the longer one.
- `GET /health` touches no key.
- Catalog paths touch only `rl:docs`.
- Copies of the API share these keys because they share Redis.

`{client}` is the normalized address from [research.md](./research.md) Decision 3.

## Configuration (env, not a table)

| Key | Default | Rule |
|---|---|---|
| `API_DOCS_ENABLED` | `true` | `true` or `false` |
| `RATE_LIMIT_ENABLED` | `true` | `true` or `false`. Integration helper sets `false` unless a suite enables it |
| `RATE_LIMIT_CLINIC_MAX` | `100` | positive integer |
| `RATE_LIMIT_CREDENTIAL_MAX` | `5` | positive integer |
| `RATE_LIMIT_DOCS_MAX` | `300` | positive integer |
| `TRUST_PROXY` | `false` | `true` or `false` |

Invalid values fail startup with the existing aggregate configuration report.

## Production package (deployment, not a row)

| Piece | Persistence | Published in production |
|---|---|---|
| API container | none | API port |
| PostgreSQL 16 | named volume | no |
| Redis 7 | named volume, AOF | no |
| RustFS 1.0.5 | named volume | `9000` only |

Restart without deleting volumes keeps relational rows, Redis AOF, and stored files. Deleting volumes deletes them.

## Existing records

This feature does not read or write clinic business tables except insofar as catalog trial calls invoke existing routes under their existing rules.
