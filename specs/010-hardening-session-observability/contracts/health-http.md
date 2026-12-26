# Contract: Health HTTP

**Feature**: `010-hardening-session-observability`

All three probes are public, unversioned, and exempt from request limits.

## `GET /health/live`

No dependency checks.

**`200`**

```json
{ "status": "ok" }
```

Returns `200` while the process is running, including when PostgreSQL, Redis, or file storage is down.

## `GET /health/ready`

**`200`** when PostgreSQL and Redis are both reachable:

```json
{
  "status": "ready",
  "components": { "database": "up", "cacheLockStore": "up" }
}
```

**`503`** when either dependency is down:

```json
{
  "status": "not_ready",
  "components": { "database": "down", "cacheLockStore": "up" }
}
```

File storage is not a readiness dependency.

## `GET /health`

Unchanged combined report. `unhealthy` remains `503`. Redis-down remains `degraded` with `200`. Production traffic control uses `/health/ready`, not this combined report and not `/health/live`.
