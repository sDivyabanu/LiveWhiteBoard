package boards

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/db"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
)

// Member is a participant with access to a board.
type Member struct {
	ID          string    `json:"id"`
	Kind        string    `json:"kind"` // "collaborator" (account) or "link" (via share link)
	UserID      *string   `json:"userId,omitempty"`
	DisplayName string    `json:"displayName"`
	Email       string    `json:"email,omitempty"`
	Permission  string    `json:"permission"`
	LinkID      *string   `json:"linkId,omitempty"`
	JoinedAt    time.Time `json:"joinedAt"`
	LastSeenAt  time.Time `json:"lastSeenAt"`
}

func (s *Service) requireOwner(ctx context.Context, id string, a auth.Actor) (Board, error) {
	b, err := s.Access(ctx, id, a)
	if err != nil {
		return Board{}, err
	}
	if b.Role != RoleOwner {
		return Board{}, errNotOwner
	}
	return b, nil
}

func requireAccountBoard(b Board) error {
	if b.Persistence != "permanent" {
		return httpx.Forbidden("account_required", "Save this board to an account to manage collaborators.")
	}
	return nil
}

// Members lists collaborators and link participants (owner only).
func (s *Service) Members(ctx context.Context, id string, a auth.Actor) ([]Member, error) {
	if _, err := s.requireOwner(ctx, id, a); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT m.id, CASE WHEN m.link_id IS NULL THEN 'collaborator' ELSE 'link' END,
		  m.user_id, COALESCE(u.display_name, 'Guest'), COALESCE(u.email::text, ''),
		  m.permission, m.link_id, m.first_joined_at, m.last_seen_at
		FROM board_members m LEFT JOIN users u ON u.id = m.user_id
		WHERE m.board_id = $1
		ORDER BY m.link_id IS NOT NULL, m.first_joined_at`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.ID, &m.Kind, &m.UserID, &m.DisplayName, &m.Email, &m.Permission, &m.LinkID, &m.JoinedAt, &m.LastSeenAt); err != nil {
			return nil, err
		}
		if m.Kind == "link" {
			m.Email = "" // link participants' emails are not disclosed
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func validPermission(p string) bool { return p == "read" || p == "write" }

// AddCollaborator grants a registered user direct access (owner only,
// account boards only).
func (s *Service) AddCollaborator(ctx context.Context, id string, a auth.Actor, email, permission string) (Member, error) {
	b, err := s.requireOwner(ctx, id, a)
	if err != nil {
		return Member{}, err
	}
	if err := requireAccountBoard(b); err != nil {
		return Member{}, err
	}
	if !validPermission(permission) {
		return Member{}, httpx.BadRequest("invalid_permission", "Permission must be read or write.")
	}
	email, err = auth.NormalizeEmail(email)
	if err != nil {
		return Member{}, err
	}
	var m Member
	var uid string
	err = s.pool.QueryRow(ctx, `SELECT id, display_name, email FROM users WHERE email = $1`, email).Scan(&uid, &m.DisplayName, &m.Email)
	if errors.Is(err, pgx.ErrNoRows) {
		return Member{}, httpx.NotFound("No LiveWhiteBoard account uses that email.")
	}
	if err != nil {
		return Member{}, err
	}
	if b.OwnerUserID != nil && *b.OwnerUserID == uid {
		return Member{}, httpx.BadRequest("already_owner", "That user already owns this board.")
	}
	err = s.pool.QueryRow(ctx, `
		INSERT INTO board_members(board_id, participant_key, user_id, permission)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (board_id, participant_key) WHERE link_id IS NULL
		DO UPDATE SET permission = EXCLUDED.permission
		RETURNING id, first_joined_at, last_seen_at`, id, "u:"+uid, uid, permission,
	).Scan(&m.ID, &m.JoinedAt, &m.LastSeenAt)
	if err != nil {
		return Member{}, err
	}
	m.Kind, m.UserID, m.Permission = "collaborator", &uid, permission
	LogActivity(ctx, s.pool, id, a, "collaborator.added", map[string]any{"user": m.DisplayName, "permission": permission})
	return m, nil
}

// RemoveMember revokes a collaborator or link participant (owner only).
func (s *Service) RemoveMember(ctx context.Context, id string, a auth.Actor, memberID string) error {
	if _, err := s.requireOwner(ctx, id, a); err != nil {
		return err
	}
	tag, err := s.pool.Exec(ctx, `DELETE FROM board_members WHERE id::text = $2 AND board_id = $1`, id, memberID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.NotFound("Member not found.")
	}
	LogActivity(ctx, s.pool, id, a, "member.removed", nil)
	return nil
}

// TransferOwnership makes another registered user the owner. The previous
// owner keeps edit access as a collaborator.
func (s *Service) TransferOwnership(ctx context.Context, id string, a auth.Actor, email string) (Board, error) {
	b, err := s.requireOwner(ctx, id, a)
	if err != nil {
		return Board{}, err
	}
	if err := requireAccountBoard(b); err != nil {
		return Board{}, err
	}
	email, err = auth.NormalizeEmail(email)
	if err != nil {
		return Board{}, err
	}
	var out Board
	err = db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		var newOwner string
		err := tx.QueryRow(ctx, `SELECT id FROM users WHERE email = $1`, email).Scan(&newOwner)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.NotFound("No LiveWhiteBoard account uses that email.")
		}
		if err != nil {
			return err
		}
		if newOwner == a.UserID {
			return httpx.BadRequest("already_owner", "You already own this board.")
		}
		if _, err := load(ctx, tx, id, true); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE whiteboards SET owner_user_id = $2, updated_at = now() WHERE id = $1`, id, newOwner); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM board_members WHERE board_id = $1 AND link_id IS NULL AND participant_key = $2`, id, "u:"+newOwner); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO board_members(board_id, participant_key, user_id, permission) VALUES ($1, $2, $3, 'write')
			ON CONFLICT (board_id, participant_key) WHERE link_id IS NULL DO UPDATE SET permission = 'write'`,
			id, "u:"+a.UserID, a.UserID); err != nil {
			return err
		}
		LogActivity(ctx, tx, id, a, "board.ownership_transferred", map[string]any{"to": email})
		out, err = load(ctx, tx, id, false)
		out.Role = RoleWrite
		return err
	})
	return out, err
}

// Activity is one audit-log entry.
type Activity struct {
	ID        int64          `json:"id"`
	ActorName string         `json:"actorName"`
	Action    string         `json:"action"`
	Details   map[string]any `json:"details"`
	CreatedAt time.Time      `json:"createdAt"`
}

// ActivityLog returns recent activity (any participant with access).
func (s *Service) ActivityLog(ctx context.Context, id string, a auth.Actor) ([]Activity, error) {
	if _, err := s.Access(ctx, id, a); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, actor_name, action, details, created_at FROM board_activity
		WHERE board_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Activity{}
	for rows.Next() {
		var x Activity
		if err := rows.Scan(&x.ID, &x.ActorName, &x.Action, &x.Details, &x.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}
