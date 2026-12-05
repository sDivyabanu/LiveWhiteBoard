// Package persistence stores durable snapshots of each board's Yjs document
// in PostgreSQL, independent of Liveblocks' own room storage.
//
// Strategy: snapshots are pulled server-side from the Liveblocks REST API
// (GET /v2/rooms/{room}/ydoc-binary), never uploaded by clients, so the
// stored state is exactly what the collaboration server holds. Editors ask
// for a snapshot after changes settle (debounced in the client) and the
// server rate-limits per board and skips unchanged documents by hash. Each
// snapshot is a full Yjs update, so recovery is a single Y.applyUpdate.
package persistence

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/boards"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks"
)

// Snapshot is snapshot metadata (the state bytes are served separately).
type Snapshot struct {
	ID        int64     `json:"id"`
	SizeBytes int       `json:"sizeBytes"`
	Kind      string    `json:"kind"`
	Label     string    `json:"label"`
	CreatedBy string    `json:"createdBy"`
	CreatedAt time.Time `json:"createdAt"`
}

// Options configures snapshotting.
type Options struct {
	MinInterval time.Duration // minimum time between auto snapshots per board
	Keep        int           // auto snapshots kept per board
	MaxBytes    int64         // refuse documents larger than this
}

// Service implements snapshot persistence.
type Service struct {
	pool   *pgxpool.Pool
	lb     *liveblocks.Client
	boards *boards.Service
	opts   Options

	mu       sync.Mutex
	lastAuto map[string]time.Time
}

// NewService creates a persistence service.
func NewService(pool *pgxpool.Pool, lb *liveblocks.Client, b *boards.Service, opts Options) *Service {
	if opts.Keep <= 0 {
		opts.Keep = 50
	}
	return &Service{pool: pool, lb: lb, boards: b, opts: opts, lastAuto: map[string]time.Time{}}
}

var errUnavailable = httpx.Unavailable("collaboration_unavailable", "Real-time collaboration is not configured on this server.")

// Capture pulls the room's current document and stores it as a snapshot.
// It returns (nil, nil) when nothing new was stored (throttled, unchanged or
// empty document).
func (s *Service) Capture(ctx context.Context, boardID string, a auth.Actor, kind, label string) (*Snapshot, error) {
	b, err := s.boards.Access(ctx, boardID, a)
	if err != nil {
		return nil, err
	}
	if !b.Role.CanWrite() {
		return nil, httpx.Forbidden("read_only", "You have view-only access to this board.")
	}
	if kind != "auto" && kind != "manual" && kind != "restore" {
		return nil, httpx.BadRequest("invalid_kind", "Snapshot kind must be auto, manual or restore.")
	}
	label = strings.Join(strings.Fields(label), " ")
	if utf8.RuneCountInString(label) > 80 {
		return nil, httpx.BadRequest("invalid_label", "Label must be at most 80 characters.")
	}
	if !s.lb.Configured() {
		return nil, errUnavailable
	}
	if kind == "auto" && !s.allowAuto(boardID) {
		return nil, nil
	}

	state, err := s.lb.GetYDocBinary(ctx, liveblocks.RoomID(boardID))
	if err != nil {
		return nil, err
	}
	// An empty Yjs document encodes to two zero bytes.
	if len(state) <= 2 {
		return nil, nil
	}
	if int64(len(state)) > s.opts.MaxBytes {
		return nil, httpx.Forbidden("board_too_large", "This board is too large to save.")
	}
	sum := sha256.Sum256(state)

	if kind == "auto" {
		var last []byte
		err := s.pool.QueryRow(ctx, `SELECT sha256 FROM board_snapshots WHERE board_id = $1 ORDER BY id DESC LIMIT 1`, boardID).Scan(&last)
		if err == nil && bytes.Equal(last, sum[:]) {
			return nil, nil // unchanged since the last snapshot
		}
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}

	who := a.DisplayName
	if who == "" {
		who = "Guest"
	}
	snap := &Snapshot{SizeBytes: len(state), Kind: kind, Label: label, CreatedBy: who}
	err = s.pool.QueryRow(ctx, `
		INSERT INTO board_snapshots(board_id, state, size_bytes, sha256, kind, label, created_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, created_at`,
		boardID, state, len(state), sum[:], kind, label, who).Scan(&snap.ID, &snap.CreatedAt)
	if err != nil {
		return nil, err
	}
	// Retention: keep the newest N auto snapshots; manual and restore points
	// are kept until the board is deleted.
	if _, err := s.pool.Exec(ctx, `
		DELETE FROM board_snapshots WHERE board_id = $1 AND kind = 'auto' AND id NOT IN (
		  SELECT id FROM board_snapshots WHERE board_id = $1 AND kind = 'auto' ORDER BY id DESC LIMIT $2)`,
		boardID, s.opts.Keep); err != nil {
		return nil, err
	}
	if _, err := s.pool.Exec(ctx, `UPDATE whiteboards SET updated_at = now() WHERE id = $1`, boardID); err != nil {
		return nil, err
	}
	if err := s.boards.Touch(ctx, boardID); err != nil {
		return nil, err
	}
	if kind != "auto" {
		boards.LogActivity(ctx, s.pool, boardID, a, "snapshot."+kind, map[string]any{"label": label})
	}
	return snap, nil
}

func (s *Service) allowAuto(boardID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	if last, ok := s.lastAuto[boardID]; ok && now.Sub(last) < s.opts.MinInterval {
		return false
	}
	s.lastAuto[boardID] = now
	if len(s.lastAuto) > 50_000 {
		for k, v := range s.lastAuto {
			if now.Sub(v) > time.Hour {
				delete(s.lastAuto, k)
			}
		}
	}
	return true
}

// List returns snapshot metadata, newest first (any participant).
func (s *Service) List(ctx context.Context, boardID string, a auth.Actor) ([]Snapshot, error) {
	if _, err := s.boards.Access(ctx, boardID, a); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT id, size_bytes, kind, label, created_by, created_at
		FROM board_snapshots WHERE board_id = $1 ORDER BY id DESC LIMIT 200`, boardID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Snapshot{}
	for rows.Next() {
		var x Snapshot
		if err := rows.Scan(&x.ID, &x.SizeBytes, &x.Kind, &x.Label, &x.CreatedBy, &x.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// State returns a snapshot's Yjs update (id 0 = latest).
func (s *Service) State(ctx context.Context, boardID string, a auth.Actor, id int64) ([]byte, error) {
	if _, err := s.boards.Access(ctx, boardID, a); err != nil {
		return nil, err
	}
	var state []byte
	var err error
	if id == 0 {
		err = s.pool.QueryRow(ctx, `SELECT state FROM board_snapshots WHERE board_id = $1 ORDER BY id DESC LIMIT 1`, boardID).Scan(&state)
	} else {
		err = s.pool.QueryRow(ctx, `SELECT state FROM board_snapshots WHERE board_id = $1 AND id = $2`, boardID, id).Scan(&state)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, httpx.NotFound("No saved version found.")
	}
	return state, err
}

// Routes mounts /api/boards/{boardID}/snapshots.
func (s *Service) Routes() http.Handler {
	r := chi.NewRouter()
	r.Get("/", httpx.H(s.handleList))
	r.Post("/", httpx.H(s.handleCapture))
	r.Get("/latest", httpx.H(s.handleState))
	r.Get("/{snapshotID}", httpx.H(s.handleState))
	return r
}

func (s *Service) handleList(w http.ResponseWriter, r *http.Request) error {
	list, err := s.List(r.Context(), chi.URLParam(r, "boardID"), auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"snapshots": list})
	return nil
}

func (s *Service) handleCapture(w http.ResponseWriter, r *http.Request) error {
	req := struct {
		Kind  string `json:"kind"`
		Label string `json:"label"`
	}{Kind: "auto"}
	if r.ContentLength != 0 {
		if err := httpx.Decode(r, &req); err != nil {
			return err
		}
	}
	snap, err := s.Capture(r.Context(), chi.URLParam(r, "boardID"), auth.ActorFrom(r.Context()), req.Kind, req.Label)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"snapshot": snap, "saved": snap != nil})
	return nil
}

func (s *Service) handleState(w http.ResponseWriter, r *http.Request) error {
	var id int64
	if v := chi.URLParam(r, "snapshotID"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 {
			return httpx.NotFound("No saved version found.")
		}
		id = n
	}
	state, err := s.State(r.Context(), chi.URLParam(r, "boardID"), auth.ActorFrom(r.Context()), id)
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "no-store")
	_, err = w.Write(state)
	return err
}
