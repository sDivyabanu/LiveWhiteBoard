package sharing

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/boards"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/db"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
)

// ErrLinkBusy is returned when every link the participant could use is at
// its simultaneous-participant limit.
var ErrLinkBusy = httpx.TooMany("link_busy", "This board has reached its limit of simultaneous participants. Try again shortly.")

// Grant is the permission a participant may use right now.
type Grant struct {
	Board boards.Board
	Role  boards.Role
	// LinkID is set when access comes from a share link (and a lease was
	// taken); it is empty for owners and direct collaborators.
	LinkID string
}

// AcquireAccess decides what the actor may do on the board at connection
// time and, for link participants, takes a connection lease.
//
// Owners and direct collaborators are never limited. Link participants are
// tried link by link (write links first); a link counts only if it is still
// valid. On each link the row is locked, stale leases are purged and the
// remaining leases of *other* participants are counted, so a participant
// reconnecting or opening a second tab renews its own lease instead of
// taking a new slot.
func (s *Service) AcquireAccess(ctx context.Context, boardID string, a auth.Actor) (Grant, error) {
	b, err := s.boards.Access(ctx, boardID, a)
	if err != nil {
		return Grant{}, err
	}
	key := a.ParticipantKey()

	// Direct access (owner or collaborator account) is not limited.
	if b.Role == boards.RoleOwner {
		return Grant{Board: b, Role: b.Role}, nil
	}
	if a.UserID != "" {
		var perm string
		err := s.pool.QueryRow(ctx, `SELECT permission FROM board_members
			WHERE board_id = $1 AND link_id IS NULL AND participant_key = $2`, boardID, "u:"+a.UserID).Scan(&perm)
		if err == nil {
			return Grant{Board: b, Role: boards.Role(perm)}, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return Grant{}, err
		}
	}

	rows, err := s.pool.Query(ctx, `
		SELECT l.id, m.permission FROM board_members m JOIN share_links l ON l.id = m.link_id
		WHERE m.board_id = $1 AND m.participant_key = ANY($2)
		  AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())
		ORDER BY (m.permission = 'write') DESC, l.created_at`, boardID, keysOf(a))
	if err != nil {
		return Grant{}, err
	}
	type cand struct{ linkID, perm string }
	var cands []cand
	for rows.Next() {
		var c cand
		if err := rows.Scan(&c.linkID, &c.perm); err != nil {
			rows.Close()
			return Grant{}, err
		}
		cands = append(cands, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return Grant{}, err
	}
	if len(cands) == 0 {
		return Grant{}, boards.ErrNotFound
	}

	for _, c := range cands {
		ok, err := s.tryLease(ctx, boardID, c.linkID, key)
		if err != nil {
			return Grant{}, err
		}
		if ok {
			if _, err := s.pool.Exec(ctx, `UPDATE board_members SET last_seen_at = now() WHERE link_id = $1 AND participant_key = ANY($2)`,
				c.linkID, keysOf(a)); err != nil {
				return Grant{}, err
			}
			return Grant{Board: b, Role: boards.Role(c.perm), LinkID: c.linkID}, nil
		}
	}
	return Grant{}, ErrLinkBusy
}

func (s *Service) tryLease(ctx context.Context, boardID, linkID, key string) (bool, error) {
	ok := false
	err := db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		var maxConcurrent *int
		var revoked bool
		err := tx.QueryRow(ctx, `SELECT max_concurrent, revoked_at IS NOT NULL OR (expires_at IS NOT NULL AND expires_at <= now())
			FROM share_links WHERE id = $1 FOR UPDATE`, linkID).Scan(&maxConcurrent, &revoked)
		if err != nil {
			return err
		}
		if revoked {
			return nil
		}
		if _, err := tx.Exec(ctx, `DELETE FROM connection_leases WHERE link_id = $1 AND expires_at <= now()`, linkID); err != nil {
			return err
		}
		if maxConcurrent != nil {
			var others int
			if err := tx.QueryRow(ctx, `SELECT count(*) FROM connection_leases WHERE link_id = $1 AND participant_key <> $2`,
				linkID, key).Scan(&others); err != nil {
				return err
			}
			if others >= *maxConcurrent {
				return nil
			}
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO connection_leases(link_id, participant_key, board_id, expires_at)
			VALUES ($1, $2, $3, now() + make_interval(secs => $4))
			ON CONFLICT (link_id, participant_key) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
			linkID, key, boardID, s.leaseTTL.Seconds()); err != nil {
			return err
		}
		ok = true
		return nil
	})
	return ok, err
}

// ReleaseLeases frees the actor's leases on a board (tab closed).
func (s *Service) ReleaseLeases(ctx context.Context, boardID string, a auth.Actor) error {
	if a.ParticipantKey() == "" {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM connection_leases WHERE board_id = $1 AND participant_key = ANY($2)`, boardID, keysOf(a))
	return err
}

// PurgeExpiredLeases removes stale leases.
func (s *Service) PurgeExpiredLeases(ctx context.Context) (int64, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM connection_leases WHERE expires_at <= now()`)
	return tag.RowsAffected(), err
}
