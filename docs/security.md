# Security model

## Secrets

- `LIVEBLOCKS_SECRET_KEY` exists only in the API's environment.
  - It is never in a `VITE_` variable, the frontend bundle, an API response, logs or git (`.env` files are ignored).
  - The API refuses keys that do not start with `sk_`.
- Every token is a 256-bit random value stored only as a SHA-256 hash. This covers session cookies, guest identity cookies, share link tokens and owner keys. Only a 6-character hint of each link token is kept for display.
- Account passwords and link passwords are hashed with bcrypt.

## Identity and requests

- Sessions (`lwb_session`) and guest identities (`lwb_gid`) are **HTTP-only** cookies with `SameSite=Lax`. They are `Secure` in production; the API refuses to start otherwise.
- CSRF protection:
  - every non-GET request must carry the custom header `X-LWB-Request`, which a cross-site form cannot send;
  - when an `Origin` header is present, it must be in `CORS_ALLOWED_ORIGINS`.
- Rate limits are per client IP: general API, auth (10/min), board creation, share inspect/redeem and owner-key recovery. The client IP is read from `X-Forwarded-For` using a fixed number of trusted proxy hops, so clients cannot spoof it.
- Errors are JSON with a stable code and a safe message. Internal causes are logged with a request id and never returned.
- Request bodies are size-limited and decoded strictly (unknown fields rejected).
- API responses carry `nosniff`, `frame-ancestors 'none'` and related headers. Vercel adds HSTS and similar headers for the frontend.

## Authorization

- Every board endpoint resolves the actor's role (`owner`, `write`, `read`) on the server.
- Boards that do not exist and boards you cannot access both return `404`, so ids cannot be probed.
- **Read-only is enforced twice by the server side**:
  - Liveblocks tokens for viewers have `room:read` + `room:presence:write`, so Liveblocks rejects their document updates;
  - every write API (snapshots, links, members, rename, delete) checks the role.
- Liveblocks tokens are minted per room after checking: the board exists and has not expired; the actor has access; the link is not revoked or expired; a simultaneous slot is free. Rooms are created with no default access.
- Share link redemption locks the link row and enforces password, expiry and the unique-participant limit. A database `CHECK` guarantees the limit even under races.
- Revoking a link, or removing a member, blocks new tokens immediately. Connected clients are disconnected at their next heartbeat (≤ 30 s). The server cannot close an existing Liveblocks socket, but the client cannot renew its token.
- Ownership:
  - Claiming a guest board requires a signed-in user plus proof of ownership: the owning guest cookie, or the owner key. Knowing the board id is never enough.
  - Claiming runs in one transaction.
  - The owner key is never placed in a URL and never shown to collaborators. Rotating it invalidates the old one.

## Data from collaborators

- Shapes read from the shared Yjs document or the clipboard are validated (`sanitizeShape`): known types only, numeric ranges, color format and text length. Unknown properties are dropped.
- Text is rendered by Konva or escaped in SVG exports. It is never inserted as HTML.
- Snapshots are pulled by the server from Liveblocks; clients cannot upload document bytes.
