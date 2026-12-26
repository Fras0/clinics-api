# Contract: Production Package

**Feature**: `009-docs-throttling-docker`

Local development keeps `docker-compose.yml`: Postgres, Redis, and RustFS, with RustFS `9000` and console `9001` published. The API still runs on the host.

Production uses `Dockerfile` and `docker-compose.prod.yml`.

## Services

| Service | Image | Health | Published ports |
|---|---|---|---|
| `api` | build from `Dockerfile` | `GET /health` | API port |
| `postgres` | `postgres:16` | `pg_isready` | none |
| `redis` | `redis:7` | `PING` | none |
| `rustfs` | `rustfs/rustfs:1.0.5` | `GET /health` on 9000 | `9000` only |

`api` starts only after the three stores are healthy. Named volumes persist Postgres, Redis, and RustFS data.

## Required production environment

Supplied at runtime, never baked into the image:

- `NODE_ENV=production`
- `DATABASE_URL`, `REDIS_URL`
- `AUTH_JWT_SECRET`, `AUTH_JWT_RENEWAL_SECRET` (distinct, 32+ characters)
- `STORAGE_ENDPOINT=http://rustfs:9000`
- `STORAGE_PUBLIC_ENDPOINT` — the address clients use for presigned upload and download
- `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` — not `rustfsadmin`
- `STORAGE_BUCKET`, `STORAGE_CORS_ORIGINS`

Optional: `API_DOCS_ENABLED`, rate-limit keys, `TRUST_PROXY`, `PORT`.

Startup with `rustfsadmin` fails, as already specified.

## Operator commands

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec api npx prisma migrate deploy
# optional: seed the administrator with the existing seed command inside the api container
```

The API process MUST NOT migrate or seed on boot.

## Smoke

After migrate:

1. `GET /health` reports the existing health states.
2. `/api/docs` is available unless `API_DOCS_ENABLED=false`.
3. An authorized staff member can complete upload permission → direct `PUT` to the public RustFS address → confirm → download, and the bytes match.
4. RustFS console port `9001` is not reachable from outside the package.
5. Restart without deleting volumes: a previously stored clinic row and a previously stored file are still present.
