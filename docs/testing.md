# Testing

## What runs where

| Suite | Command | Where it runs |
| --- | --- | --- |
| Backend unit tests (config, httpx, security, auth validation, sharing options, Liveblocks client) | `go test ./...` | Locally and in CI |
| Backend API and database tests (`internal/app`, `internal/db`) | `TEST_DATABASE_URL=… go test ./...` | CI (PostgreSQL 17 service); locally when a database is available |
| Backend formatting and static checks | `gofmt -l .`, `go vet ./...` | Locally and in CI |
| Frontend unit and component tests (Vitest + Testing Library, jsdom) | `npm test` | Locally and in CI |
| Frontend lint, format, types, build | `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build` | Locally and in CI |

Without `TEST_DATABASE_URL` the database tests are **skipped**, not passed. Each database test creates its own temporary database, so tests are isolated and can run in parallel.

Backend API tests replace Liveblocks with an in-memory fake (`internal/liveblocks/lbtest`). The fake checks requests the way the real REST API does (authorization header, permissions per room), but it is not the real service.

## Coverage by area

**Security and access control** (`internal/app`):
- CSRF header required on every state-changing request.
- Forged session cookies are ignored.
- Guessing a board id grants nothing.
- Claiming needs proof of ownership.
- Share tokens are stored hashed; invalid tokens are rejected.
- Guests cannot use advanced link options.
- Read-only participants get read-only Liveblocks permissions and cannot write snapshots.
- Revoked and expired links stop granting access, including to people who already joined.
- A permission change applies to existing participants.

**Sharing limits**:
- Unique-participant limit, with reconnects not consuming new slots.
- 20 concurrent redemptions racing for 3 remaining slots: exactly 3 succeed.
- Simultaneous-participant limit through leases and heartbeats.
- Password-protected links; custom expiry validation.

**Boards and accounts**: register, login and logout; guest and registered board creation; rename and delete; claim; owner-key recovery; collaborators and ownership transfer.

**Persistence and cleanup**: snapshot capture, list, recovery and retention; guest expiry extended by activity; expired guest boards removed from the database and their rooms deleted.

**Editor** (`frontend/src/board`):
- Shape validation and geometry.
- The Yjs document: undo and redo of local changes only, layering, concurrent text merge, restore.
- Clipboard sanitization, toolbar, style panel, keyboard shortcuts, and read-only enforcement.

**Real-time** (`frontend/src/realtime`):
- Token fetch and the mapping of every refusal (404, 410, 429, 503); retry on network errors.
- Follow-viewport math.
- Snapshot scheduling (debounce, maximum wait, flush, failure recovery).
- Recovery of empty rooms (idempotent).

**Pages**: landing, guest board creation, sign in and sign up (including the claim flow), joining through a link (password and errors), board page errors, share dialog, history and restore, dashboard.

## Latest recorded results

- **Frontend**, local run on 2026-12-05, `npx vitest run`: 12 files, 91 tests passed. Lint, format check, typecheck and build passed.
- **Backend**, local run without a database: 72 test functions. 30 passed (34 results counting subtests) and 42 database tests skipped (`internal/app` 40, `internal/db` 2).
- **Backend in CI** with PostgreSQL (`go test -race -count=1 ./...`): every package `ok`, including `internal/app` and `internal/db`. See the Actions runs on each pull request.

## Manual browser check (2026-12-05)

The editor was mounted on a local Yjs document, with no backend, in a temporary harness page and driven in a real Chromium browser. Results:

- Rectangle and pencil strokes are created in the shared document.
- Select and drag moves an object; Ctrl+Z restores its position.
- Text and sticky notes accept typing. This check found a focus bug (the new note's editor closed immediately), which was fixed in the same pull request.
- Delete and the eraser remove objects, and undo restores them.
- Fit to screen works.
- SVG, PNG and PDF exports produce valid files. PDF export now compresses the embedded image: 5.8 KB for a simple board instead of 540 KB.
- Read-only mode: editing tools are disabled, the "View only" badge is shown, and drawing attempts change nothing.

The live two-browser check below was done separately.

## Live two-browser check (2026-12-05)

Setup: the local API was connected to the project's Supabase database (session pooler) and a Liveblocks development key. The frontend ran on the Vite dev server. The owner used `localhost:5173` and the friend used `127.0.0.1:5173`, so each had its own cookies and guest identity.

| Step | Result |
| --- | --- |
| Guest creates a board without an account | Board opened, connection status "Connected" |
| Owner creates an edit link; friend opens it and joins without an account | Joined; both participants are listed on both sides |
| Friend sees the owner's strokes, including strokes drawn after joining | Yes |
| Friend draws a rectangle; it appears on the owner's board | Yes |
| Owner revokes the edit link | The friend's tab showed "You no longer have access" within the 30 s heartbeat window |
| Friend joins with a view-only link | Tools disabled, "View only" badge shown, drawing attempts change nothing |
| Server-side read-only | The real Liveblocks token issued to the viewer contains only `room:read` and `room:presence:write` |
| Persistence | Three autosave snapshots stored in Supabase; after a page refresh the board reloads with all content |

Found and fixed: the "Powered by Liveblocks" badge, shown on free plans, covered the Export button. The export controls now sit above it.

Not checked: deliberately cutting the network connection, link expiry and participant limits in the browser (covered by API tests), and the deployed environment.

## Not covered by automated tests

- Automated runs against the **real Liveblocks service**. CI uses the fake; the real service was checked manually once (see above).
- **Canvas pointer interactions** (drawing, dragging, transforming). Konva needs a real canvas, which jsdom does not provide. These need manual checks or a browser-based end-to-end suite such as Playwright.
- **Automated multi-browser sessions** (for example with Playwright). The manual check above covers the main flow.
