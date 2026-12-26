# Contract: Production Runtime

**Feature**: `010-hardening-session-observability`

## Startup

The process refuses to start when:

- `AUTH_JWT_SECRET` equals `AUTH_JWT_RENEWAL_SECRET` (every environment)
- `NODE_ENV=production` and either JWT secret is still `change-me-access-secret-min-32-chars` or `change-me-renewal-secret-min-32-chars`
- `NODE_ENV=production` and RustFS credentials are still `rustfsadmin` (already required)
- `NODE_ENV=production` and `REDIS_PASSWORD` is missing

## Catalog

When `API_DOCS_ENABLED` is unset, production defaults to off and development/test default to on. An explicit `true` or `false` wins. Catalog-off still returns `404` `docs.unavailable`.

## Headers

Every response includes Helmet's standard security headers. When the catalog is on, Content-Security-Policy is disabled so the catalog UI can run.

## Image and Compose

- Production image runs as `node`, not root
- Schema migrate remains an explicit operator command
- Production Redis is unpublished and started with `requirepass`
- Production Compose healthcheck calls `/health/ready`
- `docker-compose.yml` remains the local store-only stack

## Multi-copy checklist

Every copy shares PostgreSQL, Redis, JWT secrets, and RustFS. Logs go to stdout as JSON with `instance` and `requestId`. Reminder and retention jobs take Redis locks.
