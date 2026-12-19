# Public demo deployment

## Architecture

The public demo uses a managed PostgreSQL database, the FastAPI API service, and
a static React/Vite frontend. The browser sends API calls to the API origin
configured in `VITE_API_BASE_URL`. PostgreSQL is external to the Render
blueprint; use a managed provider such as Neon or Render Postgres and keep its
connection URL private.

The API creates tables and performs the small supported schema checks during
startup. It creates the initial `admin` account only when no matching account
exists and `INITIAL_ADMIN_PASSWORD` is configured. Inventory demo rows are
created separately by the seed command below.

## Render deployment

1. Create a managed PostgreSQL database. Copy its external connection URL,
   including `?sslmode=require` if the provider requires TLS. Both
   `postgres://` and `postgresql://` URL schemes are accepted.
2. Connect the repository to Render and deploy using the root `render.yaml`
   blueprint. The API Docker service uses the repository root as its build
   context. In the API service dashboard, set `DATABASE_URL`,
   `SECRET_KEY`, `INITIAL_ADMIN_PASSWORD`, and `OBSERVABILITY_INGEST_SECRET`.
   Generate strong secrets locally with:

   ```sh
   python -c "import secrets; print(secrets.token_urlsafe(48))"
   ```

   Use separate generated values for `SECRET_KEY` and
   `OBSERVABILITY_INGEST_SECRET`; choose a unique initial admin password of at
   least 12 characters. Do not put secret values in Git or this document.
3. Deploy the static service from the blueprint. Once Render assigns its
   frontend origin, set `VITE_API_BASE_URL` in the static service dashboard to
   the API origin (for example, `https://<your-api-service>.onrender.com`, with
   no trailing slash). Vite reads this value at build time, so redeploy the
   static site after changing it.
4. Set API `CORS_ORIGINS` to the exact static-site origin, including scheme and
   host but with no trailing slash, for example
   `https://<your-static-site>.onrender.com`. Redeploy the API after changing
   CORS settings. The existing middleware also allows HTTPS origins matching
   `*.devtunnels.ms`; `CORS_ORIGINS` itself is an exact comma-separated list,
   but it is not the only allowed origin.
5. Seed the demo inventory from the backend directory, using the same
   `DATABASE_URL` as the API:

   ```sh
   cd backend
   python -m scripts.seed_data
   ```

   In a deployed API container shell, run `python -m scripts.seed_data`; the
   Docker image configures the backend module path. This idempotent command
   creates missing warehouses, suppliers, customers, and products, and adds
   transactions only until the database contains 360. Running it again does
   not duplicate seeded rows or transactions. Table creation and the initial
   admin are handled by API startup, not this seed command.
6. Sign in with username `admin` and the value configured as
   `INITIAL_ADMIN_PASSWORD`. The first admin is created during the first
   startup against an empty database; changing the environment variable later
   does not reset an existing password.
7. To create a judge login, use the admin dashboard's Members panel. Create a
   member using the judge's chosen username and email, then share the displayed
   one-time temporary password privately. The Members flow creates a `STAFF`
   account, not another administrator. The judge must change the temporary
   password after first login.
8. Run the API smoke test from the repository root after setting
   `API_BASE_URL`, `ADMIN_USERNAME`, and `ADMIN_PASSWORD` in the environment:

   ```sh
   python scripts/smoke_test.py
   ```

   The test exercises health, login, inventory, a one-unit safe sale, a
   zero-allocation Banker's check, forecast, and observability status. It
   consumes one unit from an in-stock product.

## Environment and security notes

Use `backend/.env.production.example` and
`frontend/.env.production.example` as variable-name references only. The
Render blueprint intentionally leaves secret values for the dashboard. Keep
`ALLOW_PUBLIC_REGISTRATION=false`, `EBPF_COLLECTOR_ENABLED=false`, and
`CHATBOT_LLM_ENABLED=false` for the public demo unless you explicitly review
the implications and configure the optional provider secrets.

The eBPF collector requires Linux/WSL2 with kernel probe access. Hosted
containers generally do not have that access; the deployed app uses its
fallback collector, and the Observability panel will identify it as fallback.

## Troubleshooting

- **CORS errors:** Set `CORS_ORIGINS` to the exact frontend origin, with the
  correct `https://` scheme and no trailing slash, then redeploy the API. Note
  that the existing dev-tunnel regex remains an additional allowed-origin
  exception.
- **“APP_ENV=production requires valid secrets”:** Set a non-placeholder
  `SECRET_KEY` and `OBSERVABILITY_INGEST_SECRET` of at least 32 characters and
  an `INITIAL_ADMIN_PASSWORD` of at least 12 characters. Redeploy the API.
- **Blank dashboard after changing `VITE_API_BASE_URL`:** This is a build-time
  Vite setting. Update it on the static service and redeploy/rebuild the web
  service.
- **Free-tier cold starts:** The first request after inactivity may take longer
  while the service starts. Retry health/login after the API reports healthy.
- **PostgreSQL connection errors:** Verify the external URL, network access,
  credentials, and provider TLS requirements such as `sslmode=require`.
- **Admin cannot sign in after a password setting change:** The initial admin
  is created only once. Use the existing admin password or reset the account
  through the established administrative process; changing
  `INITIAL_ADMIN_PASSWORD` alone does not reset it.
