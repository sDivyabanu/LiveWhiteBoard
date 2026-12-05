# Architecture

```
 Browser (React SPA)
   │  /api/* (same origin: Vite proxy in dev, Vercel rewrite in prod)
   ▼
 Go API (Chi) ──────────── PostgreSQL / Supabase
   │  REST, secret key           (users, sessions, guests, boards, links,
   ▼                              members, leases, snapshots, activity)
 Liveblocks ◄──── WebSocket (room token issued by the API) ──── Browser
```

The browser talks to two services:

- **Our API**, for identity, boards, sharing, permissions and persistence.
- **Liveblocks**, for the live Yjs document and presence. It connects only with a token minted by our API for one room, with permissions our API chose.

## Backend (modular monolith)

| Package | Responsibility |
| --- | --- |
| `config` | Environment configuration with production validation. |
| `db` | pgx pool, embedded SQL migrations (advisory lock), transaction helper. |
| `httpx` | JSON errors that never leak internals; middleware for request id, client IP (hop-count `X-Forwarded-For`), logging, security headers, CORS, CSRF and body limit; token-bucket rate limiting. |
| `security` | Random tokens (256-bit), SHA-256 token hashing, bcrypt passwords. |
| `auth` | Accounts, login sessions and guest identities. Both are HTTP-only cookies whose values are stored only as hashes. Resolves the request *actor* (user or guest). |
| `boards` | Board creation (guest or user), access resolution (`owner` / `write` / `read`), rename, delete, claim, owner-key recovery, collaborators, ownership transfer, activity log. |
| `sharing` | Share links (hashed tokens), basic and advanced options, inspect and redeem with row locks, simultaneous-participant leases. |
| `liveblocks` | REST client: authorize user, create, delete and read rooms, send Yjs updates. |
| `collab` | `POST /api/liveblocks/auth`, presence heartbeat and leave. |
| `persistence` | Server-pulled snapshots, retention, restore source. |
| `cleanup` | Deletes expired guest boards (room first, then row), sessions, leases and stale guests. |
| `app` | Wiring, router and background jobs. |

### Routes

| Method and path | Purpose |
| --- | --- |
| `GET /healthz`, `GET /api/health` | Health (DB ping, Liveblocks configured). |
| `POST /api/auth/register`, `/login`, `/logout`; `GET /api/auth/me` | Accounts and sessions. |
| `POST /api/boards`; `GET /api/boards?q=` | Create (guest or user); list or search own and shared boards. |
| `GET` / `PATCH` / `DELETE /api/boards/{id}` | Read; rename (owner); delete (owner). |
| `POST /api/boards/{id}/claim`, `/recover`, `/recovery-key` | Move a guest board to an account; recover ownership with the owner key; rotate the key. |
| `GET /members`, `POST /collaborators`, `DELETE /members/{id}`, `POST /transfer`, `GET /activity` | Collaborators, ownership and activity (under `/api/boards/{id}`). |
| `GET` / `POST /links`, `PATCH` / `DELETE /links/{linkID}` | Share link management (owner). |
| `POST /api/share/inspect`, `/redeem` | Preview and join through a link (token in the body, never in logs). |
| `POST /api/liveblocks/auth` | Room token for `lwb-<boardId>`. |
| `POST /presence/heartbeat`, `/presence/leave` | Renew or release the simultaneous-connection lease. |
| `GET` / `POST /snapshots`, `GET /snapshots/latest`, `GET /snapshots/{id}` | Version history and snapshot bytes. |

## Data model

Defined in `backend/internal/db/migrations/0001_initial_schema.sql`:

- `users` (citext email, bcrypt hash) and `sessions` (token hash, expiry).
- `guest_identities` (token hash): an anonymous browser identity.
- `whiteboards`:
  - `owner_user_id` **or** `owner_guest_id`;
  - `owner_recovery_hash`;
  - `persistence` (`temporary` | `permanent`);
  - `expires_at`, set for guest boards and pushed forward by activity.
- `share_links`:
  - `token_hash` (unique) and `token_hint`;
  - permission, expiry, `max_unique`, `max_concurrent` and an optional bcrypt password;
  - `unique_count` with `CHECK (unique_count <= max_unique)`;
  - `revoked_at`.
- `board_members`: collaborators (user + permission) and link participants (user or guest + link).
- `connection_leases`: one row per active participant and link, expiring after `CONNECTION_LEASE_TTL`.
- `board_snapshots`: Yjs state bytes, SHA-256, kind `auto` / `manual` / `restore`, label, author.
- `board_activity`: audit log.

## Key flows

**Guest creates a board.**
1. `POST /api/boards` ensures a guest identity cookie.
2. It creates the board with `persistence=temporary` and `expires_at = now + GUEST_BOARD_TTL`.
3. It creates the Liveblocks room with no default access.
4. It returns a one-time **owner key**. The browser keeps the owner key in localStorage for the owner's dialog. It is never put in a URL.

**Joining through a link.**
1. `/s/<token>` calls `inspect` (title, permission, password needed?).
2. Then `redeem`. Redeem locks the link row (`SELECT … FOR UPDATE`), checks revoked, expired, password and `max_unique`, then inserts the membership.
3. Registered users are counted per account and guests per guest identity, so reopening the link never consumes another slot.

**Opening a board in real time.**
1. Liveblocks calls our `authEndpoint`.
2. The API resolves the actor's role and acquires a connection lease, which enforces `max_concurrent` per link.
3. It asks Liveblocks for a token with `room:write` (editors) or `room:read` + `room:presence:write` (viewers).
4. The client heartbeats every 30 s. The heartbeat renews the lease and returns the current role: a change triggers a reconnect (new token), and a revocation disconnects the client.

**Persistence.**
1. After local edits (3 s debounce, 15 s max wait) the client calls `POST /snapshots`.
2. The **server** downloads the room's Yjs state from Liveblocks, skips it when the hash is unchanged, throttles autosaves and keeps the newest `SNAPSHOTS_KEPT` autosaves. Manual and restore points are kept.
3. If a writer opens an empty room, the latest snapshot is applied. Yjs updates are idempotent, so concurrent recovery is safe.

**Claiming a guest board.**
1. `POST /claim` runs in one transaction.
2. It requires a signed-in user **and** proof of ownership: the guest cookie that owns the board, or the owner key.
3. It sets the owner user, clears the guest owner and the recovery hash, makes the board permanent and clears the expiry.

**Cleanup.**
1. The API's background job and the optional `cmd/cleanup` cron select expired temporary boards.
2. Each board's Liveblocks room is deleted first, then the board row (cascade).
3. Rooms that fail to delete are retried on the next pass.

## Frontend

```
src/
  lib/        API client (CSRF header, cookies), types, storage, helpers
  stores/     session store (Zustand)
  board/      editor: model + validation, BoardDoc (Yjs), Canvas (Konva),
              toolbar, style panel, text overlay, shortcuts, clipboard, export
  realtime/   Liveblocks provider/auth, BoardSession (Yjs binding), presence,
              heartbeat, persistence
  pages/      Landing, Auth, Join, Dashboard, board/ (page, share, people,
              history, owner key)
```

- **Document model.**
  - `doc.getMap('objects')` maps an object id to a `Y.Map` of properties, so concurrent edits to different properties of the same object both survive.
  - Text is a `Y.Text` updated with minimal diffs.
  - Points are immutable arrays.
  - Every object read from the shared document is validated by `sanitizeShape`.
- **Undo** uses `Y.UndoManager` scoped to the local transaction origin, so you undo only your own changes.
- **Read-only.** `BoardDoc` ignores mutations when read-only and the UI hides editing tools. The authority is the read-only Liveblocks token.
- **Code splitting.** The editor (Konva, Yjs, Liveblocks) is lazy-loaded on `/b/:id`. jsPDF loads only when exporting to PDF.

## Decisions

- **No Redis.** Rate limits are in-memory token buckets, enough for a single Render instance. Running several instances would need a shared limiter (Redis or Postgres).
- **Leases in PostgreSQL** rather than Liveblocks webhooks, so limits are enforced at token issue time without extra infrastructure.
- **Server-pulled snapshots**, so clients cannot write arbitrary document bytes into persistence.
- **Same-origin API** through a rewrite, so cookies are first-party and `SameSite=Lax` works on every browser.
