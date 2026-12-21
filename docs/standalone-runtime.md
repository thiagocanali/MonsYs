# Standalone Node.js runtime and local containers

## Purpose

The Vercel deployment remains the production hosting path. This runtime is an additional, independently tested execution target for local Docker learning and later AWS staging. It does not change the Vercel adapter or production environment.

## Runtime design

- The existing API modules remain Web API handlers exposing `default.fetch(Request): Promise<Response>`.
- `server/standalone.ts` adapts Node.js HTTP requests and responses to the Web `Request`/`Response` contract.
- The adapter maps `/api/auth/*` to Better Auth and the existing `agents`, `organizations`, `operations`, and `health` handlers. Unknown API paths return JSON 404 and never fall through to the SPA.
- Non-API GET/HEAD requests are served from the existing Vite `dist/` output, with an SPA fallback to `index.html`.
- The adapter preserves response cookies with Node's `Headers.getSetCookie()`, does not expose internal exceptions, and closes the PostgreSQL pool on SIGTERM/SIGINT.
- `tsconfig.server.json` emits the runtime and existing handlers as NodeNext JavaScript into `dist-server/`. Runtime dependencies remain production dependencies; TypeScript is only needed in the build stage.

## Container layout

The multi-stage Dockerfile installs all dependencies in the build stage, runs typecheck/tests and builds both frontend and server output, then installs production dependencies only in the runtime stage. The runtime process runs as the unprivileged `node` user.

Docker Compose starts:
- PostgreSQL 17 with a named local-only volume.
- MonsYs with the standalone Node.js runtime.
- A private host binding on `127.0.0.1:3000`.
- Health checks for PostgreSQL and the database-backed `/api/health` endpoint.

On the first initialization of the local PostgreSQL volume, the official PostgreSQL image runs the SQL files in `database/migrations/` in filename order. This is strictly for the disposable Compose database. Never point this Compose configuration or its migration mount at Neon, Supabase, Vercel, or production data. The migration scripts are not a production migration runner.

## Local usage

```sh
docker compose up --build
```

Open `http://localhost:3000`. Run the same container smoke tests separately with:

```sh
node scripts/container-smoke.mjs
```

To stop the containers while preserving the local database volume:

```sh
docker compose down
```

To discard the local database and re-run migrations from a clean volume:

```sh
docker compose down --volumes
```

The last command irreversibly deletes only the Compose volume named `monsys-postgres-data`; do not run it if that local database contains work you need.

The default Compose password and Better Auth secret are explicitly for a private local learning environment only. They must be replaced before any shared or cloud deployment. Never commit real secrets or pass production connection strings to Compose.

## Validation contract

The container smoke script checks:
1. The frontend shell responds with HTML.
2. `/api/health` can query PostgreSQL.
3. Better Auth's session route is reachable through the standalone adapter.
4. Unknown API paths return JSON 404 rather than the SPA shell.

The GitHub Actions container job builds the image, starts the Compose stack with a fresh PostgreSQL volume, waits for the app health check, runs the smoke script, and tears down the stack and its ephemeral volume even on failure.

## Explicitly out of scope

- No AWS resources, IAM roles, access keys, ECR repositories, or cloud deployments are created here.
- No production Vercel configuration, Neon database, secrets, or schema are changed.
- Rule-evaluation persistence remains opt-in; the Compose environment does not enable it.
- This adapter is an initial standalone target, not yet evidence of production readiness behind an internet-facing load balancer. Reverse-proxy trust, TLS termination, rate limits, and cloud secrets management require separate review before AWS exposure.
