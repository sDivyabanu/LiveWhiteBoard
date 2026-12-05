# LiveWhiteBoard

**Draw. Share. Collaborate.**

LiveWhiteBoard is a real-time collaborative whiteboard where you start as a guest. Anyone can create a board, draw and share a link without signing up. An optional free account keeps boards permanently and unlocks a dashboard, advanced sharing controls and collaborator management.

## Features

- **No sign-up needed**: create, draw, share and join as a guest. Guest boards are deleted 24 hours after their last activity (configurable).
- **Editor**:
  - pencil, eraser, rectangle, circle, line, arrow, text and sticky notes;
  - select, multi-select, move, resize, rotate and delete;
  - colors, fill, stroke width, font size and layer order;
  - undo and redo, copy, cut, paste and duplicate, keyboard shortcuts;
  - pan, zoom, fit to screen, and a dots / lines / no grid.
- **Export**: PNG, SVG and PDF of the whole board.
- **Real-time collaboration** (Liveblocks + Yjs):
  - live cursors with names and colors, live stroke previews and a participant list with roles;
  - follow another participant's viewport;
  - connection status and automatic reconnection;
  - concurrent text editing that merges character by character.
- **Sharing**:
  - view-only or edit links;
  - signed-in owners can also set expiry (1h, 24h, 7d, custom or never), a maximum number of participants, a maximum number at the same time, and a password;
  - multiple links per board, with per-link usage, editing and revocation.
- **Access control enforced by the server**: read-only users get read-only Liveblocks tokens, and every write API checks the role.
- **Accounts (optional)**: a dashboard with search, rename and delete; permanent boards; collaborators by email; ownership transfer. A guest can move a board into an account; this is transactional and needs proof of ownership.
- **History**: automatic snapshots, named versions, restore (with an automatic restore point) and an activity log.

## Repository layout

| Path | Contents |
| --- | --- |
| [`backend/`](backend) | Go API: Chi, pgx and PostgreSQL migrations. Modular monolith: `auth`, `boards`, `sharing`, `collab`, `persistence`, `cleanup`. |
| [`frontend/`](frontend) | React 19, TypeScript, Vite, Tailwind, React Konva, Zustand, Liveblocks + Yjs. |
| [`docs/`](docs) | [Architecture](docs/architecture.md), [deployment](docs/deployment.md), [security](docs/security.md), [testing](docs/testing.md), [final report](docs/final-report.md), [HTML implementation report](docs/implementation-report.html). |
| [`docker-compose.yml`](docker-compose.yml) | Local PostgreSQL and the API. |
| [`render.yaml`](render.yaml) | Render Blueprint (API and cleanup cron job). |
| [`frontend/vercel.json`](frontend/vercel.json) | Vercel build, `/api` rewrite and security headers. |

## Run locally

Requirements: Go 1.26+, Node 22+, Docker (or any PostgreSQL 15+), and a Liveblocks account for real-time features (the free plan works).

1. Start the database:

   ```bash
   docker compose up -d db
   ```

2. Configure and start the API:

   ```bash
   cd backend
   cp .env.example .env    # then set LIVEBLOCKS_SECRET_KEY=sk_dev_...
   set -a; . ./.env; set +a
   go run ./cmd/server     # migrations run automatically
   ```

3. Start the frontend:

   ```bash
   cd frontend
   npm ci
   npm run dev             # http://localhost:5173, proxies /api to :8080
   ```

Without `LIVEBLOCKS_SECRET_KEY` everything except live collaboration still works, and opening a board explains that real-time collaboration is unavailable.

The Liveblocks **secret** key is used only by the backend. The frontend has no Liveblocks key at all: it asks the backend for a short-lived room token.

## Checks

```bash
# Backend
cd backend
gofmt -l . && go vet ./... && go test -race ./...
# Database integration tests need a disposable database:
TEST_DATABASE_URL=postgres://lwb:lwb@localhost:5432/postgres?sslmode=disable go test ./...

# Frontend
cd frontend
npm run lint && npm run format:check && npm run typecheck && npm test && npm run build
```

CI runs all of these on every pull request, with the backend tests against a PostgreSQL 17 service. See [docs/testing.md](docs/testing.md).

## Deployment

Frontend on Vercel, API on Render, database on Supabase, real-time on Liveblocks. Step-by-step guide: [docs/deployment.md](docs/deployment.md).

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| V H P E R O L A T S | Select, pan, pencil, eraser, rectangle, circle, line, arrow, text, sticky note |
| Space + drag, mouse wheel | Pan; Ctrl/⌘ + wheel zooms |
| Ctrl/⌘ Z, Ctrl/⌘ Shift Z or Ctrl/⌘ Y | Undo, redo |
| Ctrl/⌘ C, X, V, D, A | Copy, cut, paste, duplicate, select all |
| Delete / Backspace, Esc | Delete selection, clear selection |
| `[` `]`, Shift `[` `]` | Send backward / bring forward, to back / to front |
| Arrow keys (Shift for 10 px) | Nudge selection |
| Ctrl/⌘ + / − / 1 | Zoom in, zoom out, fit to screen |
