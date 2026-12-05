// Package cleanup deletes expired guest boards and other stale data. It runs
// periodically inside the API process and can also be run as a one-shot
// command (cmd/cleanup) from a scheduler such as a Render cron job.
package cleanup

import (
	"context"
	"log/slog"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/boards"
)

// Result summarizes one cleanup pass.
type Result struct {
	BoardsDeleted   int
	RoomsFailed     int
	SessionsDeleted int64
	LeasesDeleted   int64
	GuestsDeleted   int64
}

// Run performs one cleanup pass.
//
// Expired guest boards are already unreachable (every query filters on
// expires_at), so cleanup is about reclaiming storage: deleting the board
// row cascades to share links, memberships, leases, snapshots and activity,
// and the Liveblocks room (with its stored Yjs document) is deleted too.
// Registered boards never have an expiry and are never touched.
func Run(ctx context.Context, pool *pgxpool.Pool, rooms boards.Rooms) (Result, error) {
	var res Result
	for {
		rows, err := pool.Query(ctx, `
			SELECT id FROM whiteboards
			WHERE persistence = 'temporary' AND expires_at <= now()
			ORDER BY expires_at LIMIT 200`)
		if err != nil {
			return res, err
		}
		var ids []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return res, err
			}
			ids = append(ids, id)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return res, err
		}
		if len(ids) == 0 {
			break
		}
		for _, id := range ids {
			// Delete the room first; if that fails the board row is kept
			// so the next pass retries, but the board stays inaccessible.
			if err := rooms.DeleteRoom(ctx, id); err != nil {
				slog.WarnContext(ctx, "cleanup: delete room failed", "board", id, "err", err)
				res.RoomsFailed++
				continue
			}
			tag, err := pool.Exec(ctx, `DELETE FROM whiteboards WHERE id = $1 AND persistence = 'temporary' AND expires_at <= now()`, id)
			if err != nil {
				return res, err
			}
			res.BoardsDeleted += int(tag.RowsAffected())
		}
		if res.RoomsFailed > 0 || len(ids) < 200 {
			break
		}
	}

	tag, err := pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= now()`)
	if err != nil {
		return res, err
	}
	res.SessionsDeleted = tag.RowsAffected()

	tag, err = pool.Exec(ctx, `DELETE FROM connection_leases WHERE expires_at <= now()`)
	if err != nil {
		return res, err
	}
	res.LeasesDeleted = tag.RowsAffected()

	// Guest identities unused for over a year that own nothing.
	tag, err = pool.Exec(ctx, `
		DELETE FROM guest_identities g
		WHERE g.last_seen_at < now() - interval '400 days'
		  AND NOT EXISTS (SELECT 1 FROM whiteboards w WHERE w.owner_guest_id = g.id)`)
	if err != nil {
		return res, err
	}
	res.GuestsDeleted = tag.RowsAffected()
	return res, nil
}
