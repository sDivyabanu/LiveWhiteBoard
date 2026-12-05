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

Live collaboration between two browsers was **not** checked, because it needs a running API with a database and a Liveblocks key.

## Not covered by automated tests

- A run against the **real Liveblocks service**, which needs a secret key. Token issuance, room creation and `ydoc-binary` reads are tested only against the fake.
- **Canvas pointer interactions** (drawing, dragging, transforming). Konva needs a real canvas, which jsdom does not provide. These need manual checks or a browser-based end-to-end suite such as Playwright.
- **Multi-browser real-time sessions.** See the verification steps in [deployment.md](deployment.md#5-verify).
