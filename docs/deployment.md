# Deployment

Target setup: **Supabase** (PostgreSQL), **Render** (Go API), **Vercel** (frontend), **Liveblocks** (real-time). The browser calls the API on the same origin: Vercel rewrites `/api/*` to Render, so cookies are first-party.

> None of these deployment steps have been run against live accounts by this project's automation. Follow them and verify each step with the checks at the end.

## 1. Liveblocks

1. Create a project at liveblocks.io. Use separate projects or environments for development and production.
2. Copy the **secret** key: `sk_dev_…` for development, `sk_prod_…` for production.
3. It is used only by the API, as `LIVEBLOCKS_SECRET_KEY`. Never put it in a `VITE_` variable, the frontend, logs or git. The frontend needs no Liveblocks key.

## 2. Supabase

1. Create a project and copy the connection string from **Project Settings → Database**.
2. Prefer the **session pooler** (port 5432), for example `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require`.
3. If you use the transaction pooler (port 6543), also set `DATABASE_SIMPLE_PROTOCOL=true`.
4. Migrations run automatically when the API starts (`RUN_MIGRATIONS=true`). An advisory lock makes concurrent starts safe.

## 3. Render (API)

1. **New → Blueprint**, select this repository. `render.yaml` defines:
   - `livewhiteboard-api`: a Docker web service from `backend/`, health check `/healthz`;
   - `livewhiteboard-cleanup`: a cron job running `/app/cleanup` every 15 minutes. Cron jobs need a paid plan; remove the block if you only use the API's built-in cleanup loop.
2. Fill in the secret variables Render asks for:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Supabase connection string |
   | `LIVEBLOCKS_SECRET_KEY` | `sk_prod_…` |
   | `CORS_ALLOWED_ORIGINS` | `https://<your-app>.vercel.app` (comma-separate extra domains) |
   | `PUBLIC_APP_URL` | `https://<your-app>.vercel.app`, used to build share links |

3. Already set by the Blueprint: `APP_ENV=production`, `COOKIE_SECURE=true` and `TRUSTED_PROXY_HOPS=2`. The proxy chain is browser → Vercel → Render's proxy → API, so the client IP used for rate limits is the second address from the right of `X-Forwarded-For`. If you call Render directly without Vercel, use `1`.
4. The API refuses to start in production without a Liveblocks key and secure cookies, or with `*` as a CORS origin.

## 4. Vercel (frontend)

Vercel's Git integration cannot clone this repository (it uses Git's SHA-256 object format), so the frontend is deployed with the Vercel CLI.

1. Create the project once from `frontend/`: `npx vercel link`, then `npx vercel --prod`. The project root is `frontend`, the framework Vite, the output `dist`.
2. The `/api/:path*` rewrite in [`frontend/vercel.json`](../frontend/vercel.json) points at the Render URL (currently `https://livewhiteboard-n02e.onrender.com`). Vercel rewrites cannot read environment variables, so this is a committed value.
3. Leave `VITE_API_URL` **unset** so the app calls `/api` on its own origin. The frontend needs no environment variables.
4. The second rewrite serves `index.html` for client routes (`/b/…`, `/s/…`, `/dashboard`).
5. **Automatic deploys:** [`.github/workflows/deploy-frontend.yml`](../.github/workflows/deploy-frontend.yml) builds and deploys to production on every push to `main` that touches `frontend/`. It needs one repository secret, `VERCEL_TOKEN` (Vercel → Account Settings → Tokens). The org and project ids in the workflow are identifiers, not secrets. It can also be run by hand from the Actions tab.
6. In Vercel → Project → Settings → Git, disconnect the repository so failed Git builds stop appearing.

## 5. Verify

1. `https://<api>.onrender.com/healthz` returns `{"status":"ok","database":"ok","liveblocks":true}`.
2. `https://<app>.vercel.app/api/health` returns the same through the rewrite.
3. Open the app, create a board as a guest and draw. Open the share link in a private window and confirm both windows see each other's cursors and strokes.
4. Create a **view-only** link and confirm the viewer cannot draw, and that the viewer's attempted changes never reach the other window.
5. Revoke a link and confirm the participant loses access within about 30 seconds (heartbeat interval).
6. Check the Render logs for `cleanup` entries. With a short `GUEST_BOARD_TTL` on a staging deployment, confirm an idle guest board disappears from the database and from the Liveblocks dashboard.

## Local Docker

```bash
docker compose up --build   # Postgres on :5432 and the API on :8080
```

`backend/.env` (copied from `.env.example`) is loaded by the compose file if it exists. Run the frontend with `npm run dev` in `frontend/`.

## Configuration reference

All variables with their defaults are listed in [`backend/.env.example`](../backend/.env.example). The most important ones:

| Variable | Default | Meaning |
| --- | --- | --- |
| `GUEST_BOARD_TTL` | `24h` | Guest boards are deleted this long after their last activity. |
| `CLEANUP_INTERVAL` | `10m` | How often the API's background cleanup runs. |
| `CONNECTION_LEASE_TTL` | `90s` | How long a simultaneous-participant slot survives without a heartbeat. |
| `SNAPSHOT_MIN_INTERVAL` | `10s` | Minimum time between autosaves of one board. |
| `SNAPSHOTS_KEPT` | `50` | Autosaves kept per board (named versions and restore points are kept separately). |
| `SESSION_TTL` | `720h` | Login session lifetime. |
