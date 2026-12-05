# LiveWhiteBoard: final implementation report

Date: 2026-12-05 · Repository: https://github.com/sDivyabanu/LiveWhiteBoard (private)

An HTML version with the same content in condensed form is in [implementation-report.html](implementation-report.html).

## 1. Project overview

LiveWhiteBoard ("Draw. Share. Collaborate.") is a guest-first, real-time collaborative whiteboard.

- A visitor creates a board with one click, draws immediately and shares a link. Friends join without accounts and edit together.
- Accounts are optional. They add permanent boards, a dashboard, version history, advanced link controls and collaborator management.

Stack:
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, React Konva, Zustand.
- **Real-time**: Liveblocks with Yjs (`@liveblocks/client`, `@liveblocks/react`, `@liveblocks/yjs`).
- **Backend**: Go + Chi REST API as a modular monolith.
- **Data and runtime**: PostgreSQL (Supabase-compatible) with migrations, Docker and Docker Compose.
- **Deployment targets**: Vercel, Render, Supabase, Liveblocks.

## 2. Completed functionality

Implemented and covered by automated tests, plus a manual browser check of the editor:

- **Guest flow**: create a board without an account, draw, share view or edit links, join through a link, export.
- **Editor tools**: pencil, eraser, rectangle, circle, line, arrow, text, sticky notes.
- **Editing**:
  - select, multi-select (shift-click and marquee), move, resize, rotate, delete;
  - colors, fill, stroke width, font size, layer order;
  - undo and redo (only your own changes);
  - copy, cut, paste (sanitized, also through the system clipboard), duplicate;
  - keyboard shortcuts.
- **Canvas**: pan (hand tool, space-drag, wheel), zoom (Ctrl+wheel, buttons, shortcuts), fit to screen, dots / lines / no grid.
- **Export**: PNG, SVG and PDF of the whole board.
- **Collaboration**:
  - live cursors with names and colors, live stroke previews, participant list with roles, follow another participant's viewport;
  - connection status, a lost-connection banner with reconnect;
  - concurrent character-level text editing.
- **Sharing**:
  - multiple links per board, view-only or edit;
  - for registered owners of saved boards: expiry (1h / 24h / 7d / custom / never), maximum total participants, maximum simultaneous participants, password;
  - usage display, editing and revocation.
- **Accounts**: registration, login and logout; dashboard with search, rename and delete; collaborators by email; ownership transfer.
- **Guest-to-account migration** with proof of ownership, plus owner-key recovery on another device.
- **Persistence**: server-pulled snapshots with retention, named versions, restore with an automatic restore point, recovery of empty rooms, activity log.
- **Guest board expiry** 24 h after the last activity (configurable), with server-side cleanup of the database rows and the Liveblocks rooms.

Verified live with Supabase and Liveblocks in two browsers on 2026-12-05 (see [testing.md](testing.md#live-two-browser-check-2026-12-05)). Not yet verified: the deployed environment.

## 3. Frontend architecture

- `src/lib`:
  - typed API client (cookies, CSRF header, stable `ApiError` codes);
  - localStorage helpers (display identity, owner keys, links the guest created, recent boards);
  - formatting, the link-form mapping and activity descriptions.
- `src/stores/session.ts`: Zustand session store. Guests are `user === null`.
- `src/board`: the editor, independent of networking.
  - `model.ts`: shape types, `sanitizeShape` validation and geometry.
  - `boardDoc.ts`: Yjs document API (add, update, remove, text, layering, copies, restore, undo).
  - `Canvas.tsx`: Konva stage with tools, selection, Transformer, pan and zoom.
  - `Toolbar`, `StylePanel`, `ZoomControls`, the `TextEditor` overlay, `useShortcuts`, `clipboard`, and export (`exporters`, `exportBoard`).
- `src/realtime`:
  - Liveblocks types and the auth endpoint;
  - `BoardRoom` (provider per attempt, refusal screens) and `BoardSession` (Yjs binding, presence, follow mode);
  - cursors and participants;
  - the heartbeat and persistence hooks.
- `src/pages`: Landing, Auth (including `?claim=`), Join (`/s/:token`), Dashboard, and `board/` (page, title, owner key, share, people, history).
- The board page is lazy-loaded, and jsPDF is loaded only when exporting to PDF.

## 4. Backend architecture

The Go modular monolith is in `backend/internal`:

| Package | Responsibility |
| --- | --- |
| `config` | Configuration and production validation. |
| `db` | pgx pool, embedded migrations under an advisory lock, `InTx`. |
| `httpx` | Safe JSON errors, request id, hop-count client IP, logging, security headers, CORS, CSRF, body limit, token-bucket rate limiting. |
| `security` | Tokens, hashing, bcrypt. |
| `auth` | Accounts, sessions, guest identities, actor resolution. |
| `boards` | Access control, CRUD, claim and recover, collaborators, transfer, activity. |
| `sharing` | Links, redemption, leases. |
| `liveblocks` | REST client, plus an `lbtest` fake for tests. |
| `collab` | Room tokens, heartbeat, leave. |
| `persistence` | Snapshots. |
| `cleanup` | Expiry jobs. |
| `app` | Router and background jobs. |

Binaries: `cmd/server` and `cmd/cleanup`. The route table is in [architecture.md](architecture.md#routes).

## 5. Database schema

One migration, `0001_initial_schema.sql`:

| Table | Contents |
| --- | --- |
| `users` | citext email, bcrypt hash, display name |
| `sessions` | token hash, user, expiry |
| `guest_identities` | token hash, last seen |
| `whiteboards` | id format CHECK; owner user **xor** guest; owner recovery hash; `temporary`/`permanent`; `expires_at` |
| `share_links` | token hash (unique) and hint, label, permission, expiry, `max_unique`, `max_concurrent`, password hash, `unique_count` with CHECK, `revoked_at`, last used |
| `board_members` | collaborators and link participants, with partial unique indexes per user, guest and link |
| `connection_leases` | simultaneous-participant slots with TTL |
| `board_snapshots` | Yjs state bytes, SHA-256, kind, label, author |
| `board_activity` | audit log |
| `schema_migrations` | applied migrations |

## 6. Guest authentication design

- A guest gets an anonymous identity the first time they create or join a board.
- The identity is a 256-bit random token in the HTTP-only, `SameSite=Lax` cookie `lwb_gid`. The database stores only its SHA-256 hash.
- The guest's display name and color live in localStorage and are sent when requesting a room token. The backend sanitizes the name and validates the color.
- Guests are counted as `g:<uuid>` participants.

## 7. Registered authentication design

- Email and password registration. Passwords must be 8–72 characters and are hashed with bcrypt.
- Login creates a session with a 256-bit token in the HTTP-only `lwb_session` cookie. Only its hash is stored, and the default lifetime is 30 days.
- Logout deletes the session.
- Login failures return one generic message for an unknown email or a wrong password, and auth endpoints are rate-limited (10/min per IP).
- Registered participants are counted per account (`u:<uuid>`), so the same person on two devices uses one slot.

## 8. Liveblocks integration

- The frontend uses `LiveblocksProvider` with an `authEndpoint` callback that calls `POST /api/liveblocks/auth { room, name, color }`.
- The backend:
  - maps `lwb-<boardId>` to a board;
  - resolves the role and acquires a lease;
  - calls Liveblocks `POST /v2/authorize-user` with `userId`, `userInfo` `{name, color, role}` and per-room permissions;
  - returns `{ token }`.
- Rooms are created with `defaultAccesses: []` and deleted on board deletion or expiry.
- Refusals are mapped to Liveblocks' `forbidden` result so the client stops retrying, and the page explains why. Network errors are rethrown so Liveblocks retries.

## 9. Yjs synchronization architecture

- `doc.getMap('objects')` maps an object id to a `Y.Map` of properties: type, position, size, rotation, z, colors, stroke, opacity, `points` (immutable array) and `text` (`Y.Text`).
- Updates are per property, so concurrent changes to different properties merge. Text uses minimal prefix/suffix diffs, so concurrent typing merges.
- Every read goes through `sanitizeShape`.
- Local edits use a dedicated transaction origin, so `Y.UndoManager` undoes only the local user's changes.
- Drag and resize write intermediate positions at most every 40 ms. Pencil strokes are shared through presence while drawing and written to the document once on release.

## 10. Real-time collaboration implementation

- `getYjsProviderForRoom(room)` provides the Y.Doc. The editor is created once the doc has synced.
- Presence (`cursor`, `viewport`, `stroke`) is throttled to 50 ms by Liveblocks.
- Other participants are shown with cursors, stroke previews and the participant list.
- `useSelf().canWrite` (from the token) decides whether editing is enabled.
- Follow mode mirrors a participant's visible board rectangle.
- A heartbeat every 30 s renews the lease and returns the role: a role change triggers `room.reconnect()` (new token), and a revocation disconnects the client.
- `pagehide` releases the slot.

## 11. Sharing-link implementation

- Each link token is 256-bit random. The database keeps only its SHA-256 hash and a 6-character hint, and the URL `/s/<token>` is returned once.
- `inspect` shows the board title, the permission and whether a password is needed.
- `redeem`:
  - locks the link (`SELECT … FOR UPDATE`) and checks revoked, expired, password (bcrypt) and `max_unique`;
  - records membership idempotently per participant, so reconnects do not consume slots;
  - increments `unique_count`, which a CHECK constraint bounds.
- `max_concurrent` is enforced by `connection_leases` when issuing tokens and on each heartbeat (429 `link_busy`).
- Owners can list, edit and revoke links. Guests get basic links only, and the backend returns `account_required` for advanced options.
- Tested with 20 concurrent redemptions competing for 3 slots: exactly 3 succeed.

## 12. Read-only/editable permission enforcement

- Editors receive `room:write`. Viewers receive `room:read` + `room:presence:write`, so Liveblocks rejects their document updates.
- Every REST write checks the role on the server.
- The UI also disables tools and `BoardDoc` ignores mutations, but these are conveniences, not the security boundary.
- Permission changes on a link apply to existing participants (tested), and clients reconnect for a new token within one heartbeat.

## 13. Guest board lifecycle

1. Created as `temporary` with `expires_at = now + GUEST_BOARD_TTL` (24 h).
2. Activity pushes `expires_at` forward: issuing a room token (opening or joining the board) and saving a snapshot (which follows every edit). Merely keeping an idle board open does not.
3. The API's background loop (`CLEANUP_INTERVAL`, default 10 min) and the optional `cmd/cleanup` cron select expired temporary boards. Each board's Liveblocks room is deleted first, then the row (cascade). Failed room deletions are retried on the next pass.
4. The same jobs remove expired sessions, expired leases and stale guest identities.

## 14. Guest-to-account migration

- **Save board** sends a signed-in user to `POST /api/boards/{id}/claim`; a signed-out user goes to sign-up with `?claim=`, which claims right after registration.
- The claim runs in one transaction and requires proof of ownership: the owning guest cookie, or the owner key. A board id alone is never enough (tested).
- It sets `owner_user_id`, clears the guest owner and recovery hash, makes the board permanent and removes the expiry.
- The owner key also lets a guest recover ownership on another device (`/recover`, which rotates the key). The key is never put in URLs and never shown to collaborators.

## 15. Permanent persistence strategy

- Liveblocks holds the live Yjs document.
- PostgreSQL holds snapshots. After local edits the client asks for a snapshot (3 s debounce, 15 s maximum wait, flush on page hide).
- The **server** downloads `ydoc-binary` from Liveblocks:
  - unchanged states are skipped by hash, and autosaves are throttled (`SNAPSHOT_MIN_INTERVAL`);
  - the newest `SNAPSHOTS_KEPT` autosaves are kept, plus all named versions and restore points;
  - the size is capped (`MAX_SNAPSHOT_BYTES`, 8 MiB).
- If a writer opens an empty room, the latest snapshot is applied. This is idempotent under concurrency.
- Restore saves a restore point, then rewrites the shared document while keeping object identities.

## 16. Security implementation

See [security.md](security.md). Summary:

- **Secrets**:
  - the Liveblocks secret is backend-only and validated as `sk_…`;
  - all tokens are stored hashed; passwords use bcrypt.
- **Requests**:
  - HTTP-only, `SameSite=Lax` cookies, required to be `Secure` in production;
  - CSRF through a custom header plus an Origin allow-list;
  - rate limits on the API, auth, board creation, share and recovery;
  - hop-count client IP, so `X-Forwarded-For` cannot be spoofed;
  - strict JSON decoding with body limits;
  - safe errors with request ids;
  - security headers on the API and on Vercel.
- **Access**:
  - inaccessible boards return 404;
  - every room token is issued after server-side checks;
  - read-only is enforced by Liveblocks and the API;
  - collaborator data is sanitized, and text is never rendered as HTML.

## 17. Testing performed

- **Backend**:
  - unit tests (config, httpx middleware and rate limiting, tokens and passwords, validation, sharing options, Liveblocks client against a fake server);
  - API integration tests against PostgreSQL through the real router, with a fake Liveblocks (40 tests in `internal/app`): auth, boards, claim and recovery, collaborators, sharing limits and races, revocation, expiry, permission changes, room authorization, heartbeat limits, snapshots, retention and cleanup.
- **Frontend**: Vitest + Testing Library, 12 files covering the model and document, clipboard, editor UI, shortcuts, real-time auth, scheduling and recovery, all pages and dialogs.
- **Manual**: the editor in Chromium on a temporary harness page. Covered drawing, select and move, undo, text and notes, delete, eraser, fit, export to all three formats, and read-only. This check found two defects, which were fixed in PR #10: focus loss on new notes, and oversized PDF exports.
- **Live two-browser check** with the local API on Supabase and a Liveblocks dev key. Covered:
  - guest board creation;
  - joining through an edit link without an account, with sync in both directions;
  - revocation disconnecting the friend within the heartbeat window;
  - a view-only link (UI disabled, and the real token contains only `room:read` + `room:presence:write`);
  - autosaves in Supabase, and the board surviving a refresh.

  This check found the Liveblocks badge covering the Export button, which is now fixed.
- **Not performed**: tests against the deployed stack, a deliberate network cut, and browser end-to-end automation (Playwright).

## 18. Exact test results

- **Frontend** (local, 2026-12-05, `npx vitest run`): **12 test files passed, 91 tests passed, 0 failed.**
- **Backend** (local, no database, `go test -count=1 ./...`):
  - 72 test functions: **30 passed (34 results with subtests), 0 failed, 42 skipped**;
  - the skipped tests are the database tests (`internal/app` 40, `internal/db` 2), which need `TEST_DATABASE_URL`.
- **Backend in GitHub Actions** with a PostgreSQL 17 service (`go test -race -count=1 ./...`): every package `ok`, including `internal/app` and `internal/db`. For example, run 47503232188 on PR #10: Backend (Go) passed in 2m11s and Frontend (React) passed in 34s. CI does not run in verbose mode, so per-test counts for the database tests come from the test functions present (40 + 2), not from a CI tally.

## 19. Build and lint results

- **Frontend**:
  - `npm run lint` (oxlint, `--deny-warnings`): 0 warnings;
  - `npm run format:check` (Prettier): clean;
  - `npm run typecheck` (`tsc -b`): 0 errors;
  - `npm run build`: success. The main chunk is about 282 kB (90 kB gzip) and the lazy board chunk about 725 kB (220 kB gzip).
- **Backend**: `gofmt -l .` reports nothing, `go vet ./...` is clean and `go build ./...` succeeds in CI. The Docker image builds the `server` and `cleanup` binaries on distroless.

## 20. Deployment readiness

Ready to deploy, but **not deployed**:

- `frontend/vercel.json`: rewrite, SPA fallback, headers.
- `render.yaml`: Docker web service with health check, plus a cleanup cron job.
- Migrations run on start.
- The production config refuses unsafe settings.
- Step-by-step guide and verification: [deployment.md](deployment.md).

## 21. Required environment variables

**Backend** (see `backend/.env.example`):

| Variable | Notes |
| --- | --- |
| `APP_ENV` | `development` / `production` / `test` |
| `PORT` | default 8080 |
| `DATABASE_URL` | required |
| `DATABASE_SIMPLE_PROTOCOL` | `true` for poolers in transaction mode |
| `LIVEBLOCKS_SECRET_KEY` | `sk_…`; required in production |
| `LIVEBLOCKS_API_URL` | default `https://api.liveblocks.io` |
| `CORS_ALLOWED_ORIGINS` | frontend origin(s) |
| `PUBLIC_APP_URL` | used to build share links |
| `COOKIE_SECURE` | `true` in production |
| `COOKIE_DOMAIN` | optional |
| `TRUSTED_PROXY_HOPS` | 2 behind Vercel + Render |
| `GUEST_BOARD_TTL` | default 24h |
| `CLEANUP_INTERVAL` | default 10m |
| `SESSION_TTL` | default 720h |
| `CONNECTION_LEASE_TTL` | default 90s |
| `SNAPSHOT_MIN_INTERVAL` | default 10s |
| `SNAPSHOTS_KEPT` | default 50 |
| `RUN_MIGRATIONS` | default true |
| `MAX_BODY_BYTES` | default 64 KiB |
| `MAX_SNAPSHOT_BYTES` | default 8 MiB |

**Frontend**: `VITE_API_URL` only, and it should stay empty so the app uses the same-origin `/api`. The frontend has no secrets.

**Tests**: `TEST_DATABASE_URL`.

## 22. External configuration still required

1. A Liveblocks project and secret key (dev and prod).
2. A Supabase project and connection string.
3. A Render Blueprint deployment with the secret variables.
4. A Vercel project with root `frontend`, and the Render URL in `vercel.json` if it differs from `livewhiteboard-api.onrender.com`.
5. Optionally, a paid Render plan for the cleanup cron job.
6. The verification steps in [deployment.md §5](deployment.md#5-verify), including a two-browser real-time test.

## 23. Known limitations

- Real-time behavior is covered automatically only against a Liveblocks fake. The real service was checked manually, once.
- Revocation is effective for new tokens immediately. A client that is already connected is disconnected by itself within one heartbeat (30 s), because the server cannot close an existing Liveblocks socket.
- Rate limits are in-memory (single instance). Horizontal scaling would need a shared store; Redis was deliberately not added.
- Guests can copy a link's full URL again only in the browser that created it, because tokens are stored hashed.
- There is no pinch-to-zoom gesture on touch devices, and no end-to-end browser test suite.
- The board chunk is large (Konva, Yjs, Liveblocks), but it is lazy-loaded.
- PR #1's merge commit was created by the GitHub merge button, with a GitHub noreply author and GitHub as committer. It is the only commit on `main` not authored and committed as sDivyabanu, and it was not rewritten because that would require a force-push. All later merges were done locally as sDivyabanu.

## 24. Local setup instructions

```bash
docker compose up -d db
cd backend && cp .env.example .env   # set LIVEBLOCKS_SECRET_KEY=sk_dev_…
set -a; . ./.env; set +a; go run ./cmd/server
cd ../frontend && npm ci && npm run dev   # http://localhost:5173
```

## 25. Deployment instructions

Summary of [deployment.md](deployment.md):

1. Create a Liveblocks project and copy the `sk_prod_…` key.
2. Create a Supabase project and copy the session-pooler URL.
3. Render → New Blueprint from this repository. Fill in `DATABASE_URL`, `LIVEBLOCKS_SECRET_KEY`, `CORS_ALLOWED_ORIGINS` and `PUBLIC_APP_URL`.
4. Vercel → import with root `frontend`. Set the Render URL in `vercel.json` and leave `VITE_API_URL` empty.
5. Verify `/healthz`, `/api/health` and a two-browser session.

## 26. Git commit summary

- `main` has **123 commits**: 110 regular commits and 13 merge commits.
- **122** are authored and committed by `sDivyabanu <sDivyabanu09@gmail.com>`. The exception is PR #1's merge commit (see §23).
- No commit contains a `Co-authored-by` trailer or an AI identity.
- No force-push was used, and no secrets were committed.

Commits per PR: #1 21, #2 7, #3 5, #4 9, #5 9, #6 24, #7 12, #8 8, #9 6, #10 8. There is 1 initial commit, and this report's PR adds more.

## 27. PR links and merge status

| PR | Title | Status |
| --- | --- | --- |
| [#1](https://github.com/sDivyabanu/LiveWhiteBoard/pull/1) | Backend foundation: Go API skeleton, schema, migrations and CI | Merged |
| [#2](https://github.com/sDivyabanu/LiveWhiteBoard/pull/2) | Accounts, login sessions and anonymous guest identities | Merged |
| [#3](https://github.com/sDivyabanu/LiveWhiteBoard/pull/3) | Whiteboards: guest-first creation, access control, claiming and collaborators | Merged |
| [#4](https://github.com/sDivyabanu/LiveWhiteBoard/pull/4) | Sharing links: read/edit links, advanced limits and race-safe redemption | Merged |
| [#5](https://github.com/sDivyabanu/LiveWhiteBoard/pull/5) | Real-time authorization: Liveblocks tokens, snapshots and guest cleanup | Merged |
| [#6](https://github.com/sDivyabanu/LiveWhiteBoard/pull/6) | Frontend foundation: landing page, auth pages, join flow and API client | Merged |
| [#7](https://github.com/sDivyabanu/LiveWhiteBoard/pull/7) | Whiteboard editor: drawing tools, selection, undo, shortcuts and export | Merged |
| [#8](https://github.com/sDivyabanu/LiveWhiteBoard/pull/8) | Real-time collaboration: Liveblocks room, presence, persistence and board page | Merged |
| [#9](https://github.com/sDivyabanu/LiveWhiteBoard/pull/9) | Sharing, collaborators, version history and dashboard UI | Merged |
| [#10](https://github.com/sDivyabanu/LiveWhiteBoard/pull/10) | Deployment config, documentation and editor focus/PDF fixes | Merged |

This report is added by a separate pull request opened after #10.

## 28. Remaining work

Definition-of-done status:

- **Done and tested in code**: items 1–5, 10 and 12–20, including the API-level enforcement of read-only links, expiry, limits and revocation.
- **Verified live on 2026-12-05**: items 6–10 (a friend joins, both edit, changes sync, view-only is enforced) and the refresh part of item 11.
- **Not yet verified**: recovery from a deliberate network interruption (item 11), and everything on the deployed environment.

Suggested next steps:

1. Test a deliberate network interruption and reconnection.
2. Deploy and complete the deployment checks.
3. Add a Playwright end-to-end suite (two contexts: draw, share, join, read-only, revoke).
4. Add a shared rate-limit store if running more than one API instance.
5. Optionally add pinch zoom, image upload and comments.
