-- LiveWhiteBoard initial schema.
-- All secrets (session tokens, guest identity tokens, owner recovery keys,
-- share tokens, passwords) are stored only as hashes.

CREATE EXTENSION IF NOT EXISTS citext;

-- Registered accounts.
CREATE TABLE users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email         citext NOT NULL UNIQUE,
    display_name  text   NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
    password_hash text   NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Login sessions for registered users (HTTP-only cookie holds the raw token).
CREATE TABLE sessions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash   bytea NOT NULL UNIQUE,
    user_agent   text NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);
CREATE INDEX sessions_expires_at_idx ON sessions(expires_at);

-- Anonymous browser identities. Every visitor that creates or joins a board
-- gets one (HTTP-only cookie). It identifies a participant for unique-user
-- counting and owns guest boards.
CREATE TABLE guest_identities (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash   bytea NOT NULL UNIQUE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE whiteboards (
    id                  text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9]{10,32}$'),
    title               text NOT NULL DEFAULT 'Untitled board'
                        CHECK (char_length(title) BETWEEN 1 AND 120),
    owner_user_id       uuid REFERENCES users(id) ON DELETE CASCADE,
    owner_guest_id      uuid REFERENCES guest_identities(id) ON DELETE SET NULL,
    -- Hash of the guest owner recovery key (null once claimed by an account).
    owner_recovery_hash bytea,
    persistence         text NOT NULL DEFAULT 'temporary'
                        CHECK (persistence IN ('temporary', 'permanent')),
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    last_activity_at    timestamptz NOT NULL DEFAULT now(),
    expires_at          timestamptz,
    CONSTRAINT whiteboards_permanent_needs_owner
        CHECK (persistence = 'temporary' OR (owner_user_id IS NOT NULL AND expires_at IS NULL)),
    CONSTRAINT whiteboards_temporary_expires
        CHECK (persistence = 'permanent' OR expires_at IS NOT NULL)
);
CREATE INDEX whiteboards_owner_user_idx ON whiteboards(owner_user_id, updated_at DESC);
CREATE INDEX whiteboards_owner_guest_idx ON whiteboards(owner_guest_id);
CREATE INDEX whiteboards_expires_idx ON whiteboards(expires_at) WHERE persistence = 'temporary';

CREATE TABLE share_links (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id           text NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
    token_hash         bytea NOT NULL UNIQUE,
    -- First characters of the token, safe to display for identification.
    token_hint         text NOT NULL,
    label              text NOT NULL DEFAULT '' CHECK (char_length(label) <= 80),
    permission         text NOT NULL CHECK (permission IN ('read', 'write')),
    expires_at         timestamptz,
    max_unique         integer CHECK (max_unique IS NULL OR max_unique BETWEEN 1 AND 10000),
    max_concurrent     integer CHECK (max_concurrent IS NULL OR max_concurrent BETWEEN 1 AND 10000),
    password_hash      text,
    unique_count       integer NOT NULL DEFAULT 0 CHECK (unique_count >= 0),
    revoked_at         timestamptz,
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    last_used_at       timestamptz,
    CONSTRAINT share_links_unique_within_limit
        CHECK (max_unique IS NULL OR unique_count <= max_unique)
);
CREATE INDEX share_links_board_idx ON share_links(board_id, created_at DESC);

-- Participants with access to a board. A row is either a direct collaborator
-- (link_id NULL, user account) or a redemption of a share link by a user or
-- anonymous guest. participant_key is 'u:<uuid>' or 'g:<uuid>'.
CREATE TABLE board_members (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id        text NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
    link_id         uuid REFERENCES share_links(id) ON DELETE CASCADE,
    participant_key text NOT NULL CHECK (participant_key ~ '^[ug]:[0-9a-f-]{36}$'),
    user_id         uuid REFERENCES users(id) ON DELETE CASCADE,
    guest_id        uuid REFERENCES guest_identities(id) ON DELETE CASCADE,
    permission      text NOT NULL CHECK (permission IN ('read', 'write')),
    first_joined_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT board_members_one_identity CHECK ((user_id IS NULL) <> (guest_id IS NULL)),
    CONSTRAINT board_members_direct_is_user CHECK (link_id IS NOT NULL OR user_id IS NOT NULL)
);
-- One membership per participant per link, and one direct membership per user.
CREATE UNIQUE INDEX board_members_link_participant_uq
    ON board_members(link_id, participant_key) WHERE link_id IS NOT NULL;
CREATE UNIQUE INDEX board_members_direct_uq
    ON board_members(board_id, participant_key) WHERE link_id IS NULL;
CREATE INDEX board_members_board_participant_idx ON board_members(board_id, participant_key);
CREATE INDEX board_members_user_idx ON board_members(user_id) WHERE user_id IS NOT NULL;

-- Short-lived leases used to enforce "maximum simultaneous participants".
-- A connected client renews its lease with a heartbeat; stale leases expire.
CREATE TABLE connection_leases (
    link_id         uuid NOT NULL REFERENCES share_links(id) ON DELETE CASCADE,
    participant_key text NOT NULL,
    board_id        text NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
    expires_at      timestamptz NOT NULL,
    PRIMARY KEY (link_id, participant_key)
);
CREATE INDEX connection_leases_expires_idx ON connection_leases(expires_at);

-- Yjs document snapshots (full state as a Yjs update, V1 encoding).
CREATE TABLE board_snapshots (
    id          bigserial PRIMARY KEY,
    board_id    text NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
    state       bytea NOT NULL,
    size_bytes  integer NOT NULL,
    sha256      bytea NOT NULL,
    kind        text NOT NULL DEFAULT 'auto' CHECK (kind IN ('auto', 'manual', 'restore')),
    label       text NOT NULL DEFAULT '' CHECK (char_length(label) <= 80),
    created_by  text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_snapshots_board_idx ON board_snapshots(board_id, created_at DESC);

-- Human-readable audit trail of meaningful board events (not pointer moves).
CREATE TABLE board_activity (
    id         bigserial PRIMARY KEY,
    board_id   text NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
    actor_key  text NOT NULL DEFAULT '',
    actor_name text NOT NULL DEFAULT '',
    action     text NOT NULL,
    details    jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_activity_board_idx ON board_activity(board_id, created_at DESC);
