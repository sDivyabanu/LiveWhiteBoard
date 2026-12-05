// Package boards manages whiteboards: creation, access resolution, rename,
// deletion, guest ownership, recovery and claiming into an account.
package boards

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/db"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/security"
)

// Role is an actor's effective permission on a board.
type Role string

const (
	RoleNone  Role = ""
	RoleRead  Role = "read"
	RoleWrite Role = "write"
	RoleOwner Role = "owner"
)

// CanWrite reports whether the role may modify document content.
func (r Role) CanWrite() bool { return r == RoleWrite || r == RoleOwner }

// CanRead reports whether the role may view the board.
func (r Role) CanRead() bool { return r != RoleNone }

// Rooms creates and deletes collaboration rooms. It is implemented by the
// Liveblocks client; NoopRooms is used when Liveblocks is not configured.
type Rooms interface {
	CreateRoom(ctx context.Context, roomID string) error
	DeleteRoom(ctx context.Context, roomID string) error
}

// NoopRooms does nothing (rooms are then created lazily on first connect).
type NoopRooms struct{}

func (NoopRooms) CreateRoom(context.Context, string) error { return nil }
func (NoopRooms) DeleteRoom(context.Context, string) error { return nil }

// Board is the API representation of a whiteboard.
type Board struct {
	ID             string     `json:"id"`
	Title          string     `json:"title"`
	Persistence    string     `json:"persistence"`
	OwnerUserID    *string    `json:"-"`
	OwnerGuestID   *string    `json:"-"`
	OwnerName      string     `json:"ownerName,omitempty"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
	LastActivityAt time.Time  `json:"lastActivityAt"`
	ExpiresAt      *time.Time `json:"expiresAt"`
	Role           Role       `json:"role"`
}

// Service implements board operations.
type Service struct {
	pool     *pgxpool.Pool
	rooms    Rooms
	guestTTL time.Duration
}

// NewService creates a board service.
func NewService(pool *pgxpool.Pool, rooms Rooms, guestTTL time.Duration) *Service {
	if rooms == nil {
		rooms = NoopRooms{}
	}
	return &Service{pool: pool, rooms: rooms, guestTTL: guestTTL}
}

// ErrNotFound is returned both for missing boards and for boards the actor
// may not see, so board ids cannot be probed.
var ErrNotFound = httpx.NotFound("This board does not exist or you do not have access to it.")

var errNotOwner = httpx.Forbidden("not_owner", "Only the board owner can do this.")

// CleanTitle validates a board title.
func CleanTitle(s string) (string, error) {
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return "Untitled board", nil
	}
	if utf8.RuneCountInString(s) > 120 {
		return "", httpx.BadRequest("invalid_title", "Title must be at most 120 characters.")
	}
	return s, nil
}

// ValidBoardID rejects malformed ids before they reach the database.
func ValidBoardID(id string) bool {
	if len(id) < 10 || len(id) > 32 {
		return false
	}
	for _, r := range id {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			return false
		}
	}
	return true
}

// Querier is satisfied by both the pool and a transaction.
type Querier interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

const boardColumns = `b.id, b.title, b.persistence, b.owner_user_id, b.owner_guest_id,
	COALESCE(u.display_name, ''), b.created_at, b.updated_at, b.last_activity_at, b.expires_at`

func scanBoard(row pgx.Row) (Board, error) {
	var b Board
	err := row.Scan(&b.ID, &b.Title, &b.Persistence, &b.OwnerUserID, &b.OwnerGuestID,
		&b.OwnerName, &b.CreatedAt, &b.UpdatedAt, &b.LastActivityAt, &b.ExpiresAt)
	return b, err
}

// load fetches a live (non-expired) board.
func load(ctx context.Context, q Querier, id string, forUpdate bool) (Board, error) {
	if !ValidBoardID(id) {
		return Board{}, ErrNotFound
	}
	sql := `SELECT ` + boardColumns + ` FROM whiteboards b LEFT JOIN users u ON u.id = b.owner_user_id
		WHERE b.id = $1 AND (b.expires_at IS NULL OR b.expires_at > now())`
	if forUpdate {
		sql += ` FOR UPDATE OF b`
	}
	b, err := scanBoard(q.QueryRow(ctx, sql, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Board{}, ErrNotFound
	}
	return b, err
}

// participantKeys lists every identity of the actor (account and browser).
func participantKeys(a auth.Actor) []string {
	var keys []string
	if a.UserID != "" {
		keys = append(keys, "u:"+a.UserID)
	}
	if a.GuestID != "" {
		keys = append(keys, "g:"+a.GuestID)
	}
	return keys
}

// RoleOf computes the actor's role on board b. Link-based access only counts
// while the link is neither revoked nor expired.
func RoleOf(ctx context.Context, q Querier, b Board, a auth.Actor) (Role, error) {
	if a.UserID != "" && b.OwnerUserID != nil && *b.OwnerUserID == a.UserID {
		return RoleOwner, nil
	}
	if a.GuestID != "" && b.OwnerGuestID != nil && *b.OwnerGuestID == a.GuestID && b.OwnerUserID == nil {
		return RoleOwner, nil
	}
	keys := participantKeys(a)
	if len(keys) == 0 {
		return RoleNone, nil
	}
	var perm string
	err := q.QueryRow(ctx, `
		SELECT m.permission FROM board_members m
		LEFT JOIN share_links l ON l.id = m.link_id
		WHERE m.board_id = $1 AND m.participant_key = ANY($2)
		  AND (m.link_id IS NULL OR (l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())))
		ORDER BY (m.permission = 'write') DESC
		LIMIT 1`, b.ID, keys).Scan(&perm)
	if errors.Is(err, pgx.ErrNoRows) {
		return RoleNone, nil
	}
	if err != nil {
		return RoleNone, err
	}
	return Role(perm), nil
}

// Access loads a board and the actor's role, returning ErrNotFound when the
// actor has no access at all.
func (s *Service) Access(ctx context.Context, id string, a auth.Actor) (Board, error) {
	return AccessWith(ctx, s.pool, id, a)
}

// AccessWith is Access using the given querier (e.g. an open transaction).
func AccessWith(ctx context.Context, q Querier, id string, a auth.Actor) (Board, error) {
	b, err := load(ctx, q, id, false)
	if err != nil {
		return Board{}, err
	}
	role, err := RoleOf(ctx, q, b, a)
	if err != nil {
		return Board{}, err
	}
	if !role.CanRead() {
		return Board{}, ErrNotFound
	}
	b.Role = role
	return b, nil
}

// Created is returned once when a board is created. RecoveryKey is only set
// for guest boards and is never retrievable again.
type Created struct {
	Board       Board  `json:"board"`
	RecoveryKey string `json:"recoveryKey,omitempty"`
}

// Create makes a new board. Registered users get a permanent board; guests
// get a temporary board owned by their browser identity plus a recovery key.
func (s *Service) Create(ctx context.Context, a auth.Actor, title string) (Created, error) {
	title, err := CleanTitle(title)
	if err != nil {
		return Created{}, err
	}
	var out Created
	for attempt := 0; attempt < 3; attempt++ {
		id := security.NewBoardID()
		var row pgx.Row
		if a.IsUser() {
			row = s.pool.QueryRow(ctx, `
				WITH ins AS (
					INSERT INTO whiteboards(id, title, owner_user_id, persistence)
					VALUES ($1, $2, $3, 'permanent') RETURNING *)
				SELECT `+strings.ReplaceAll(boardColumns, "b.", "ins.")+` FROM ins LEFT JOIN users u ON u.id = ins.owner_user_id`,
				id, title, a.UserID)
		} else {
			if a.GuestID == "" {
				return Created{}, errors.New("guest identity required")
			}
			key := security.NewToken()
			out.RecoveryKey = key
			row = s.pool.QueryRow(ctx, `
				WITH ins AS (
					INSERT INTO whiteboards(id, title, owner_guest_id, owner_recovery_hash, persistence, expires_at)
					VALUES ($1, $2, $3, $4, 'temporary', now() + make_interval(secs => $5)) RETURNING *)
				SELECT `+strings.ReplaceAll(boardColumns, "b.", "ins.")+` FROM ins LEFT JOIN users u ON u.id = ins.owner_user_id`,
				id, title, a.GuestID, security.HashToken(key), s.guestTTL.Seconds())
		}
		out.Board, err = scanBoard(row)
		if db.IsUniqueViolation(err) {
			continue // astronomically unlikely id collision
		}
		if err != nil {
			return Created{}, err
		}
		break
	}
	out.Board.Role = RoleOwner
	LogActivity(ctx, s.pool, out.Board.ID, a, "board.created", nil)
	if err := s.rooms.CreateRoom(ctx, out.Board.ID); err != nil {
		// The room is also created lazily on first connection, so a
		// transient Liveblocks failure must not block board creation.
		slog.WarnContext(ctx, "create collaboration room failed", "board", out.Board.ID, "err", err)
	}
	return out, nil
}

// ListOwned returns boards owned by or shared directly with a user.
func (s *Service) ListForUser(ctx context.Context, userID, query string, limit int) ([]Board, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	query = strings.TrimSpace(query)
	if len(query) > 100 {
		query = query[:100]
	}
	rows, err := s.pool.Query(ctx, `
		SELECT `+boardColumns+`,
		  CASE WHEN b.owner_user_id = $1 THEN 'owner' ELSE m.permission END
		FROM whiteboards b
		LEFT JOIN users u ON u.id = b.owner_user_id
		LEFT JOIN board_members m ON m.board_id = b.id AND m.link_id IS NULL AND m.user_id = $1
		WHERE (b.owner_user_id = $1 OR m.id IS NOT NULL)
		  AND (b.expires_at IS NULL OR b.expires_at > now())
		  AND ($2 = '' OR b.title ILIKE '%' || $2 || '%')
		ORDER BY b.updated_at DESC
		LIMIT $3`, userID, escapeLike(query), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Board{}
	for rows.Next() {
		var b Board
		var role string
		if err := rows.Scan(&b.ID, &b.Title, &b.Persistence, &b.OwnerUserID, &b.OwnerGuestID,
			&b.OwnerName, &b.CreatedAt, &b.UpdatedAt, &b.LastActivityAt, &b.ExpiresAt, &role); err != nil {
			return nil, err
		}
		b.Role = Role(role)
		out = append(out, b)
	}
	return out, rows.Err()
}

func escapeLike(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

// Rename changes a board title (owner only).
func (s *Service) Rename(ctx context.Context, id string, a auth.Actor, title string) (Board, error) {
	b, err := s.Access(ctx, id, a)
	if err != nil {
		return Board{}, err
	}
	if b.Role != RoleOwner {
		return Board{}, errNotOwner
	}
	if title, err = CleanTitle(title); err != nil {
		return Board{}, err
	}
	if _, err := s.pool.Exec(ctx, `UPDATE whiteboards SET title = $2, updated_at = now() WHERE id = $1`, id, title); err != nil {
		return Board{}, err
	}
	LogActivity(ctx, s.pool, id, a, "board.renamed", map[string]any{"title": title})
	b.Title = title
	return b, nil
}

// Delete permanently removes a board, its snapshots, links and members, and
// its collaboration room (owner only).
func (s *Service) Delete(ctx context.Context, id string, a auth.Actor) error {
	b, err := s.Access(ctx, id, a)
	if err != nil {
		return err
	}
	if b.Role != RoleOwner {
		return errNotOwner
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM whiteboards WHERE id = $1`, id); err != nil {
		return err
	}
	if err := s.rooms.DeleteRoom(ctx, id); err != nil {
		slog.WarnContext(ctx, "delete collaboration room failed", "board", id, "err", err)
	}
	return nil
}

// Claim transfers a guest board to the logged-in user. The caller must prove
// guest ownership with either the owning browser identity or the recovery
// key; the board id alone is never enough. The whole transfer is one
// transaction, and the Yjs document is untouched (it lives in the room and
// in snapshots keyed by board id), so no content can be lost.
func (s *Service) Claim(ctx context.Context, id string, a auth.Actor, recoveryKey string) (Board, error) {
	if !a.IsUser() {
		return Board{}, httpx.Unauthorized("Sign in to save this board to your account.")
	}
	var out Board
	err := db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		b, err := load(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if b.OwnerUserID != nil {
			if *b.OwnerUserID == a.UserID {
				out = b
				out.Role = RoleOwner
				return nil // already claimed by this user: idempotent
			}
			return ErrNotFound
		}
		var recoveryHash []byte
		if err := tx.QueryRow(ctx, `SELECT owner_recovery_hash FROM whiteboards WHERE id = $1`, id).Scan(&recoveryHash); err != nil {
			return err
		}
		ownsByBrowser := a.GuestID != "" && b.OwnerGuestID != nil && *b.OwnerGuestID == a.GuestID
		ownsByKey := recoveryKey != "" && security.ValidTokenFormat(recoveryKey) &&
			recoveryHash != nil && security.EqualHash(recoveryHash, security.HashToken(recoveryKey))
		if !ownsByBrowser && !ownsByKey {
			return httpx.Forbidden("not_owner", "You can only save boards you created.")
		}
		if _, err := tx.Exec(ctx, `
			UPDATE whiteboards SET owner_user_id = $2, owner_guest_id = NULL, owner_recovery_hash = NULL,
			  persistence = 'permanent', expires_at = NULL, updated_at = now()
			WHERE id = $1`, id, a.UserID); err != nil {
			return err
		}
		// Existing share links keep working; attribute them to the new owner
		// so they appear in the owner's link management.
		if _, err := tx.Exec(ctx, `UPDATE share_links SET created_by_user_id = $2 WHERE board_id = $1 AND created_by_user_id IS NULL`, id, a.UserID); err != nil {
			return err
		}
		LogActivity(ctx, tx, id, a, "board.claimed", nil)
		out, err = load(ctx, tx, id, false)
		out.Role = RoleOwner
		return err
	})
	return out, err
}

// Recover re-binds a guest board to the current browser using the recovery
// key (e.g. on a new device), and rotates the key.
func (s *Service) Recover(ctx context.Context, id string, a auth.Actor, recoveryKey string) (Created, error) {
	if a.GuestID == "" {
		return Created{}, errors.New("guest identity required")
	}
	if !security.ValidTokenFormat(recoveryKey) {
		return Created{}, httpx.Forbidden("invalid_recovery_key", "That owner key is not valid for this board.")
	}
	var out Created
	err := db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		b, err := load(ctx, tx, id, true)
		if err != nil {
			return err
		}
		var hash []byte
		if err := tx.QueryRow(ctx, `SELECT owner_recovery_hash FROM whiteboards WHERE id = $1`, id).Scan(&hash); err != nil {
			return err
		}
		if b.OwnerUserID != nil || hash == nil || !security.EqualHash(hash, security.HashToken(recoveryKey)) {
			return httpx.Forbidden("invalid_recovery_key", "That owner key is not valid for this board.")
		}
		newKey := security.NewToken()
		if _, err := tx.Exec(ctx, `UPDATE whiteboards SET owner_guest_id = $2, owner_recovery_hash = $3 WHERE id = $1`,
			id, a.GuestID, security.HashToken(newKey)); err != nil {
			return err
		}
		LogActivity(ctx, tx, id, a, "board.ownership_recovered", nil)
		b.OwnerGuestID = &a.GuestID
		b.Role = RoleOwner
		out = Created{Board: b, RecoveryKey: newKey}
		return nil
	})
	return out, err
}

// RotateRecoveryKey issues a fresh recovery key for a guest board, owner
// only. The previous key stops working immediately.
func (s *Service) RotateRecoveryKey(ctx context.Context, id string, a auth.Actor) (string, error) {
	b, err := s.Access(ctx, id, a)
	if err != nil {
		return "", err
	}
	if b.Role != RoleOwner {
		return "", errNotOwner
	}
	if b.Persistence != "temporary" {
		return "", httpx.Conflict("not_guest_board", "This board belongs to an account and has no owner key.")
	}
	key := security.NewToken()
	if _, err := s.pool.Exec(ctx, `UPDATE whiteboards SET owner_recovery_hash = $2 WHERE id = $1`, id, security.HashToken(key)); err != nil {
		return "", err
	}
	return key, nil
}

// Touch records meaningful activity: it bumps last_activity_at and slides
// the expiry window of temporary boards.
func (s *Service) Touch(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE whiteboards SET last_activity_at = now(),
		  expires_at = CASE WHEN persistence = 'temporary' THEN now() + make_interval(secs => $2) ELSE NULL END
		WHERE id = $1 AND (expires_at IS NULL OR expires_at > now())`, id, s.guestTTL.Seconds())
	return err
}

// LogActivity appends an audit entry. Failures are logged, not returned:
// the audit trail must never block the user's action.
func LogActivity(ctx context.Context, q Querier, boardID string, a auth.Actor, action string, details map[string]any) {
	if details == nil {
		details = map[string]any{}
	}
	b, _ := json.Marshal(details)
	name := a.DisplayName
	if name == "" {
		name = "Guest"
	}
	if _, err := q.Exec(ctx, `INSERT INTO board_activity(board_id, actor_key, actor_name, action, details) VALUES ($1,$2,$3,$4,$5)`,
		boardID, a.ParticipantKey(), name, action, b); err != nil {
		slog.WarnContext(ctx, "log activity failed", "err", err)
	}
}
