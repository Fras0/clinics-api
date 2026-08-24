# Contract: Health Endpoint

**Scope**: Phase 0 | **Source**: [spec.md](../spec.md) FR-005, FR-006; Clarifications Session 2026-08-24 | **Data model**: [data-model.md](../data-model.md#entity-healthreport)

## Endpoint

```text
GET /health
```

- **Namespace**: Un-versioned stable root path (probe endpoints exempt from the `/api/v1` business namespace).
- **Auth**: None (intentionally public until Phase 1 authentication arrives).
- **Content-Type**: `application/json`
- **Performance**: < 500 ms p95 under normal conditions; per-dependency probes bounded by timeout (default 2 s) — endpoint never hangs even when dependencies are unresponsive.

## Request

No parameters. Language headers are not consumed by this endpoint (status words are fixed contract tokens, not user-facing prose).

## Response — 200 OK (service routable)

Overall status is `healthy` or `degraded`; both use HTTP 200 so load balancers keep routing.

### Healthy — all dependencies reachable

```json
{
  "status": "healthy",
  "components": {
    "database": "up",
    "cacheLockStore": "up"
  }
}
```

### Degraded — cache/lock store unreachable, database reachable

```json
{
  "status": "degraded",
  "components": {
    "database": "up",
    "cacheLockStore": "down"
  }
}
```

## Response — 503 Service Unavailable (service pulled from rotation)

Unhealthy — relational database unreachable (regardless of cache/lock store state):

```json
{
  "status": "unhealthy",
  "components": {
    "database": "down",
    "cacheLockStore": "up"
  }
}
```

(`cacheLockStore` may be `"down"` in an unhealthy response when both dependencies have failed.)

## Status derivation rules

| database probe | cache/lock store probe | `status` | HTTP |
|---|---|---|---|
| up | up | `healthy` | 200 |
| up | down / timeout | `degraded` | 200 |
| down / timeout | any | `unhealthy` | 503 |

- Probes execute at request time, concurrently, each with a bounded timeout; a timed-out probe counts as `down`.
- The failing component must always be identifiable from `components` (US1 scenarios 3 & 5).

## Acceptance test hooks

| Spec reference | Assertion |
|---|---|
| US1-2 | Valid config + reachable DB ⇒ 200 `healthy`, `database: "up"` |
| US1-3 / edge case | DB down after startup ⇒ response still returns promptly with 503 `unhealthy`, `database: "down"` |
| US1-5 | DB up + store down ⇒ 200 `degraded`, `cacheLockStore: "down"` |
| US4-6 | Cache/lock store down reflected in health reporting |
| SC-003 | p95 < 500 ms normal; degraded/unhealthy flip within 5 s of dependency loss |
