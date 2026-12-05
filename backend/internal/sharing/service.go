package sharing

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/boards"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/db"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/security"
)

// Link is the owner's view of a share link. The token itself is never
// stored; it is only returned once, on creation.
type Link struct {
	ID            string     `json:"id"`
	BoardID       string     `json:"boardId"`
	TokenHint     string     `json:"tokenHint"`
	Label         string     `json:"label"`
	Permission    string     `json:"permission"`
	ExpiresAt     *time.Time `json:"expiresAt"`
	MaxUnique     *int       `json:"maxUnique"`
	MaxConcurrent *int       `json:"maxConcurrent"`
	HasPassword   bool       `json:"hasPassword"`
	UniqueCount   int        `json:"uniqueCount"`
	ActiveCount   int        `json:"activeCount"`
	RevokedAt     *time.Time `json:"revokedAt"`
	CreatedAt     time.Time  `json:"createdAt"`
	LastUsedAt    *time.Time `json:"lastUsedAt"`
	Status        string     `json:"status"` // active | expired | revoked | full
}

// CreatedLink is returned once on creation and includes the secret URL.
type CreatedLink struct {
	Link  Link   `json:"link"`
	Token string `json:"token"`
	URL   string `json:"url"`
}

// Service implements share links.
type Service struct {
	pool     *pgxpool.Pool
	boards   *boards.Service
	appURL   string
	leaseTTL time.Duration
	now      func() time.Time
}

// NewService creates a sharing service.
func NewService(pool *pgxpool.Pool, b *boards.Service, appURL string, leaseTTL time.Duration) *Service {
	return &Service{pool: pool, boards: b, appURL: appURL, leaseTTL: leaseTTL, now: time.Now}
}

var (
	errNotOwner        = httpx.Forbidden("not_owner", "Only the board owner can manage share links.")
	errAccountRequired = httpx.Forbidden("account_required", "Expiry, participant limits and passwords require a free account.")
	errInvalidLink     = httpx.NotFound("This share link is invalid.")
	errLinkRevoked     = httpx.Gone("link_revoked", "This share link has been revoked by the board owner.")
	errLinkExpired     = httpx.Gone("link_expired", "This share link has expired.")
	errLinkFull        = httpx.Forbidden("link_full", "This share link has reached its maximum number of participants.")
	errPasswordNeeded  = &httpx.Error{Status: 401, Code: "password_required", Message: "This link is password protected."}
	errWrongPassword   = &httpx.Error{Status: 401, Code: "wrong_password", Message: "Incorrect password."}
)

func (s *Service) ownerBoard(ctx context.Context, boardID string, a auth.Actor) (boards.Board, error) {
	b, err := s.boards.Access(ctx, boardID, a)
	if err != nil {
		return boards.Board{}, err
	}
	if b.Role != boards.RoleOwner {
		return boards.Board{}, errNotOwner
	}
	return b, nil
}

// Create makes a new link. Guests may only choose the permission (basic
// sharing); advanced options require a permanent, account-owned board.
func (s *Service) Create(ctx context.Context, boardID string, a auth.Actor, in LinkInput) (CreatedLink, error) {
	b, err := s.ownerBoard(ctx, boardID, a)
	if err != nil {
		return CreatedLink{}, err
	}
	if !validPermission(in.Permission) {
		return CreatedLink{}, httpx.BadRequest("invalid_permission", "Permission must be read or write.")
	}
	if in.Advanced() && (!a.IsUser() || b.Persistence != "permanent") {
		return CreatedLink{}, errAccountRequired
	}
	label, err := cleanLabel(in.Label)
	if err != nil {
		return CreatedLink{}, err
	}
	exp, _, err := resolveExpiry(in, s.now())
	if err != nil {
		return CreatedLink{}, err
	}
	if err := validateLimit(in.MaxUnique, "Maximum participants"); err != nil {
		return CreatedLink{}, err
	}
	if err := validateLimit(in.MaxConcurrent, "Maximum simultaneous participants"); err != nil {
		return CreatedLink{}, err
	}
	var pwHash *string
	if in.Password != nil && *in.Password != "" {
		h, err := security.HashLinkPassword(*in.Password)
		if err != nil {
			return CreatedLink{}, httpx.BadRequest("invalid_password", "Link password must be 4 to 72 characters.")
		}
		pwHash = &h
	}
	var createdBy *string
	if a.IsUser() {
		createdBy = &a.UserID
	}
	token := security.NewToken()
	var id string
	err = s.pool.QueryRow(ctx, `
		INSERT INTO share_links(board_id, token_hash, token_hint, label, permission, expires_at,
		  max_unique, max_concurrent, password_hash, created_by_user_id)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
		boardID, security.HashToken(token), token[:6], label, in.Permission, exp,
		in.MaxUnique, in.MaxConcurrent, pwHash, createdBy).Scan(&id)
	if err != nil {
		return CreatedLink{}, err
	}
	boards.LogActivity(ctx, s.pool, boardID, a, "link.created", map[string]any{"permission": in.Permission, "label": label})
	link, err := s.get(ctx, boardID, id)
	if err != nil {
		return CreatedLink{}, err
	}
	return CreatedLink{Link: link, Token: token, URL: s.appURL + "/s/" + token}, nil
}

const linkSelect = `
	SELECT l.id, l.board_id, l.token_hint, l.label, l.permission, l.expires_at, l.max_unique,
	  l.max_concurrent, l.password_hash IS NOT NULL, l.unique_count,
	  (SELECT count(*) FROM connection_leases c WHERE c.link_id = l.id AND c.expires_at > now())::int,
	  l.revoked_at, l.created_at, l.last_used_at
	FROM share_links l`

func scanLink(row pgx.Row, now time.Time) (Link, error) {
	var l Link
	err := row.Scan(&l.ID, &l.BoardID, &l.TokenHint, &l.Label, &l.Permission, &l.ExpiresAt, &l.MaxUnique,
		&l.MaxConcurrent, &l.HasPassword, &l.UniqueCount, &l.ActiveCount, &l.RevokedAt, &l.CreatedAt, &l.LastUsedAt)
	if err != nil {
		return l, err
	}
	switch {
	case l.RevokedAt != nil:
		l.Status = "revoked"
	case l.ExpiresAt != nil && !l.ExpiresAt.After(now):
		l.Status = "expired"
	case l.MaxUnique != nil && l.UniqueCount >= *l.MaxUnique:
		l.Status = "full"
	default:
		l.Status = "active"
	}
	return l, nil
}

func (s *Service) get(ctx context.Context, boardID, linkID string) (Link, error) {
	l, err := scanLink(s.pool.QueryRow(ctx, linkSelect+` WHERE l.board_id = $1 AND l.id::text = $2`, boardID, linkID), s.now())
	if errors.Is(err, pgx.ErrNoRows) {
		return Link{}, httpx.NotFound("Share link not found.")
	}
	return l, err
}

// List returns all links of a board with usage figures (owner only).
func (s *Service) List(ctx context.Context, boardID string, a auth.Actor) ([]Link, error) {
	if _, err := s.ownerBoard(ctx, boardID, a); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, linkSelect+` WHERE l.board_id = $1 ORDER BY l.created_at DESC`, boardID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Link{}
	for rows.Next() {
		l, err := scanLink(rows, s.now())
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// Update changes link settings (owner only). Only provided fields change.
func (s *Service) Update(ctx context.Context, boardID, linkID string, a auth.Actor, in LinkInput) (Link, error) {
	b, err := s.ownerBoard(ctx, boardID, a)
	if err != nil {
		return Link{}, err
	}
	if in.Advanced() && (!a.IsUser() || b.Persistence != "permanent") {
		return Link{}, errAccountRequired
	}
	if in.Permission != "" && !validPermission(in.Permission) {
		return Link{}, httpx.BadRequest("invalid_permission", "Permission must be read or write.")
	}
	exp, expSet, err := resolveExpiry(in, s.now())
	if err != nil {
		return Link{}, err
	}
	if err := validateLimit(in.MaxUnique, "Maximum participants"); err != nil {
		return Link{}, err
	}
	if err := validateLimit(in.MaxConcurrent, "Maximum simultaneous participants"); err != nil {
		return Link{}, err
	}
	err = db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		var uniqueCount int
		var revoked *time.Time
		err := tx.QueryRow(ctx, `SELECT unique_count, revoked_at FROM share_links WHERE board_id = $1 AND id::text = $2 FOR UPDATE`,
			boardID, linkID).Scan(&uniqueCount, &revoked)
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.NotFound("Share link not found.")
		}
		if err != nil {
			return err
		}
		if revoked != nil {
			return httpx.Conflict("link_revoked", "Revoked links cannot be changed. Create a new link instead.")
		}
		if in.Permission != "" {
			if _, err := tx.Exec(ctx, `UPDATE share_links SET permission = $2 WHERE id::text = $1`, linkID, in.Permission); err != nil {
				return err
			}
			// Existing participants follow the link's new permission.
			if _, err := tx.Exec(ctx, `UPDATE board_members SET permission = $2 WHERE link_id::text = $1`, linkID, in.Permission); err != nil {
				return err
			}
		}
		if in.Label != nil {
			label, err := cleanLabel(in.Label)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE share_links SET label = $2 WHERE id::text = $1`, linkID, label); err != nil {
				return err
			}
		}
		if expSet {
			if _, err := tx.Exec(ctx, `UPDATE share_links SET expires_at = $2 WHERE id::text = $1`, linkID, exp); err != nil {
				return err
			}
		}
		if in.ClearLimits {
			if _, err := tx.Exec(ctx, `UPDATE share_links SET max_unique = NULL, max_concurrent = NULL WHERE id::text = $1`, linkID); err != nil {
				return err
			}
		}
		if in.MaxUnique != nil {
			if *in.MaxUnique < uniqueCount {
				return httpx.BadRequest("invalid_limit", "Maximum participants cannot be lower than the number who already joined.")
			}
			if _, err := tx.Exec(ctx, `UPDATE share_links SET max_unique = $2 WHERE id::text = $1`, linkID, *in.MaxUnique); err != nil {
				return err
			}
		}
		if in.MaxConcurrent != nil {
			if _, err := tx.Exec(ctx, `UPDATE share_links SET max_concurrent = $2 WHERE id::text = $1`, linkID, *in.MaxConcurrent); err != nil {
				return err
			}
		}
		if in.Password != nil {
			var h *string
			if *in.Password != "" {
				v, err := security.HashLinkPassword(*in.Password)
				if err != nil {
					return httpx.BadRequest("invalid_password", "Link password must be 4 to 72 characters.")
				}
				h = &v
			}
			if _, err := tx.Exec(ctx, `UPDATE share_links SET password_hash = $2 WHERE id::text = $1`, linkID, h); err != nil {
				return err
			}
		}
		boards.LogActivity(ctx, tx, boardID, a, "link.updated", nil)
		return nil
	})
	if err != nil {
		return Link{}, err
	}
	return s.get(ctx, boardID, linkID)
}

// Revoke permanently disables a link and disconnects its leases. Members
// who joined through it lose access immediately because access checks
// require a non-revoked link.
func (s *Service) Revoke(ctx context.Context, boardID, linkID string, a auth.Actor) error {
	if _, err := s.ownerBoard(ctx, boardID, a); err != nil {
		return err
	}
	tag, err := s.pool.Exec(ctx, `UPDATE share_links SET revoked_at = COALESCE(revoked_at, now()) WHERE board_id = $1 AND id::text = $2`, boardID, linkID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.NotFound("Share link not found.")
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM connection_leases WHERE link_id::text = $1`, linkID); err != nil {
		return err
	}
	boards.LogActivity(ctx, s.pool, boardID, a, "link.revoked", nil)
	return nil
}

// linkRow is a share link loaded by token for redemption.
type linkRow struct {
	id           string
	boardID      string
	boardTitle   string
	permission   string
	expiresAt    *time.Time
	maxUnique    *int
	uniqueCount  int
	passwordHash *string
	revokedAt    *time.Time
}

func (s *Service) loadByToken(ctx context.Context, q boards.Querier, token string, forUpdate bool) (linkRow, error) {
	if !security.ValidTokenFormat(token) {
		return linkRow{}, errInvalidLink
	}
	sql := `SELECT l.id, l.board_id, b.title, l.permission, l.expires_at, l.max_unique, l.unique_count,
		  l.password_hash, l.revoked_at
		FROM share_links l JOIN whiteboards b ON b.id = l.board_id
		WHERE l.token_hash = $1 AND (b.expires_at IS NULL OR b.expires_at > now())`
	if forUpdate {
		sql += ` FOR UPDATE OF l`
	}
	var r linkRow
	err := q.QueryRow(ctx, sql, security.HashToken(token)).Scan(&r.id, &r.boardID, &r.boardTitle, &r.permission,
		&r.expiresAt, &r.maxUnique, &r.uniqueCount, &r.passwordHash, &r.revokedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return linkRow{}, errInvalidLink
	}
	return r, err
}

func (s *Service) checkUsable(r linkRow) error {
	if r.revokedAt != nil {
		return errLinkRevoked
	}
	if r.expiresAt != nil && !r.expiresAt.After(s.now()) {
		return errLinkExpired
	}
	return nil
}

// Inspection is what the join page learns before redeeming.
type Inspection struct {
	BoardTitle       string `json:"boardTitle"`
	Permission       string `json:"permission"`
	RequiresPassword bool   `json:"requiresPassword"`
	AlreadyMember    bool   `json:"alreadyMember"`
}

// Inspect validates a token without consuming a participant slot.
func (s *Service) Inspect(ctx context.Context, token string, a auth.Actor) (Inspection, error) {
	r, err := s.loadByToken(ctx, s.pool, token, false)
	if err != nil {
		return Inspection{}, err
	}
	if err := s.checkUsable(r); err != nil {
		return Inspection{}, err
	}
	out := Inspection{BoardTitle: r.boardTitle, Permission: r.permission, RequiresPassword: r.passwordHash != nil}
	if key := a.ParticipantKey(); key != "" {
		var exists bool
		_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM board_members WHERE link_id = $1 AND participant_key = ANY($2))`,
			r.id, keysOf(a)).Scan(&exists)
		out.AlreadyMember = exists
	}
	return out, nil
}

func keysOf(a auth.Actor) []string {
	var keys []string
	if a.UserID != "" {
		keys = append(keys, "u:"+a.UserID)
	}
	if a.GuestID != "" {
		keys = append(keys, "g:"+a.GuestID)
	}
	return keys
}

// Redemption is the result of joining via a link.
type Redemption struct {
	BoardID    string `json:"boardId"`
	Permission string `json:"permission"`
	Role       string `json:"role"`
}

// Redeem joins the actor to the board through a link.
//
// Concurrency: the link row is locked (SELECT … FOR UPDATE) for the whole
// transaction, so concurrent redemptions of the same link are serialized and
// the final free slot can only be taken once. A participant that already
// redeemed the link (same account or same browser) re-enters without
// consuming another slot, and password checks are skipped for them.
func (s *Service) Redeem(ctx context.Context, token, password string, a auth.Actor) (Redemption, error) {
	key := a.ParticipantKey()
	if key == "" {
		return Redemption{}, errors.New("participant identity required")
	}
	var out Redemption
	err := db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		r, err := s.loadByToken(ctx, tx, token, true)
		if err != nil {
			return err
		}
		if err := s.checkUsable(r); err != nil {
			return err
		}
		out.BoardID = r.boardID

		// Owners and direct collaborators do not consume link slots.
		// Use the transaction's connection: borrowing another pool connection
		// while holding the row lock could exhaust the pool under contention.
		b, err := boards.AccessWith(ctx, tx, r.boardID, a)
		if err == nil && b.Role == boards.RoleOwner {
			out.Permission, out.Role = "write", string(b.Role)
			return nil
		}

		var existingID string
		err = tx.QueryRow(ctx, `SELECT id FROM board_members WHERE link_id = $1 AND participant_key = ANY($2) LIMIT 1`,
			r.id, keysOf(a)).Scan(&existingID)
		switch {
		case err == nil:
			if _, err := tx.Exec(ctx, `UPDATE board_members SET last_seen_at = now() WHERE id = $1`, existingID); err != nil {
				return err
			}
		case errors.Is(err, pgx.ErrNoRows):
			if r.passwordHash != nil {
				if password == "" {
					return errPasswordNeeded
				}
				if !security.CheckPassword(*r.passwordHash, password) {
					return errWrongPassword
				}
			}
			if r.maxUnique != nil && r.uniqueCount >= *r.maxUnique {
				return errLinkFull
			}
			var userID, guestID *string
			if a.UserID != "" {
				userID = &a.UserID
			} else {
				guestID = &a.GuestID
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO board_members(board_id, link_id, participant_key, user_id, guest_id, permission)
				VALUES ($1, $2, $3, $4, $5, $6)`, r.boardID, r.id, key, userID, guestID, r.permission); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE share_links SET unique_count = unique_count + 1 WHERE id = $1`, r.id); err != nil {
				return err
			}
			boards.LogActivity(ctx, tx, r.boardID, a, "participant.joined", map[string]any{"permission": r.permission})
		default:
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE share_links SET last_used_at = now() WHERE id = $1`, r.id); err != nil {
			return err
		}
		out.Permission = r.permission
		out.Role = r.permission
		return nil
	})
	if err != nil {
		return Redemption{}, err
	}
	// Report the effective role (a collaborator with write access who opens a
	// read link keeps write access).
	if b, err := s.boards.Access(ctx, out.BoardID, a); err == nil {
		out.Role = string(b.Role)
	}
	return out, nil
}
