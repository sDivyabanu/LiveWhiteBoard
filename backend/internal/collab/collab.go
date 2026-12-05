// Package collab authorizes real-time collaboration: it issues Liveblocks
// access tokens scoped to a single room with the participant's actual
// permission, and renews/releases connection leases.
package collab

import (
	"context"
	"crypto/sha256"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/boards"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/sharing"
)

// Service wires sharing decisions to Liveblocks tokens.
type Service struct {
	lb     *liveblocks.Client
	share  *sharing.Service
	boards *boards.Service
}

// NewService creates a collaboration service.
func NewService(lb *liveblocks.Client, share *sharing.Service, b *boards.Service) *Service {
	return &Service{lb: lb, share: share, boards: b}
}

var errUnavailable = httpx.Unavailable("collaboration_unavailable",
	"Real-time collaboration is not configured on this server.")

// Palette of participant colors (readable on a white canvas).
var palette = []string{"#e11d48", "#ea580c", "#ca8a04", "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#c026d3", "#db2777", "#0d9488"}

var hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// colorFor derives a stable color from the participant key.
func colorFor(key string) string {
	sum := sha256.Sum256([]byte(key))
	return palette[int(sum[0])%len(palette)]
}

// cleanGuestName sanitizes a self-chosen guest display name.
func cleanGuestName(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	var b strings.Builder
	for _, r := range s {
		if r >= 0x20 && r != 0x7f && r != '<' && r != '>' {
			b.WriteRune(r)
		}
	}
	s = b.String()
	if utf8.RuneCountInString(s) > 40 {
		s = string([]rune(s)[:40])
	}
	if s == "" {
		return "Guest"
	}
	return s
}

type authRequest struct {
	Room  string `json:"room"`
	Name  string `json:"name,omitempty"`
	Color string `json:"color,omitempty"`
}

// Authorize issues a Liveblocks token for one board room.
//
// The backend verifies, in order: the room maps to a board; the board exists
// and has not expired; the actor owns it, is a collaborator or redeemed a
// link that is still neither revoked nor expired; a simultaneous-connection
// slot is available. The token's permissions come from that server-side
// decision only; nothing in the request can raise them.
func (s *Service) Authorize(ctx context.Context, a auth.Actor, req authRequest) (string, sharing.Grant, error) {
	if !s.lb.Configured() {
		return "", sharing.Grant{}, errUnavailable
	}
	boardID, ok := liveblocks.BoardID(req.Room)
	if !ok || !boards.ValidBoardID(boardID) {
		return "", sharing.Grant{}, boards.ErrNotFound
	}
	if a.ParticipantKey() == "" {
		return "", sharing.Grant{}, boards.ErrNotFound
	}
	grant, err := s.share.AcquireAccess(ctx, boardID, a)
	if err != nil {
		return "", sharing.Grant{}, err
	}
	perms := liveblocks.PermRead
	if grant.Role.CanWrite() {
		perms = liveblocks.PermWrite
	}
	name := a.DisplayName
	if !a.IsUser() {
		name = cleanGuestName(req.Name)
	}
	color := req.Color
	if !hexColor.MatchString(color) {
		color = colorFor(a.ParticipantKey())
	}
	token, err := s.lb.AuthorizeUser(ctx, a.ParticipantKey(),
		liveblocks.UserInfo{Name: name, Color: color, Role: string(grant.Role)},
		liveblocks.RoomID(boardID), perms)
	if err != nil {
		return "", sharing.Grant{}, fmt.Errorf("authorize liveblocks user: %w", err)
	}
	if err := s.boards.Touch(ctx, boardID); err != nil {
		slog.WarnContext(ctx, "touch board", "err", err)
	}
	return token, grant, nil
}

// Routes mounts /api/liveblocks.
func (s *Service) Routes() http.Handler {
	r := chi.NewRouter()
	r.Post("/auth", httpx.H(s.handleAuth))
	return r
}

// BoardRoutes mounts /api/boards/{boardID}/presence.
func (s *Service) BoardRoutes() http.Handler {
	r := chi.NewRouter()
	r.Post("/heartbeat", httpx.H(s.handleHeartbeat))
	r.Post("/leave", httpx.H(s.handleLeave))
	return r
}

func (s *Service) handleAuth(w http.ResponseWriter, r *http.Request) error {
	var req authRequest
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	token, _, err := s.Authorize(r.Context(), auth.ActorFrom(r.Context()), req)
	if err != nil {
		return err
	}
	// Liveblocks' client expects exactly {"token": "..."}.
	httpx.JSON(w, http.StatusOK, map[string]string{"token": token})
	return nil
}

// handleHeartbeat renews the caller's connection lease and reports its
// current role, so clients notice revocations and permission changes.
func (s *Service) handleHeartbeat(w http.ResponseWriter, r *http.Request) error {
	boardID := chi.URLParam(r, "boardID")
	grant, err := s.share.AcquireAccess(r.Context(), boardID, auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"role": string(grant.Role)})
	return nil
}

func (s *Service) handleLeave(w http.ResponseWriter, r *http.Request) error {
	if err := s.share.ReleaseLeases(r.Context(), chi.URLParam(r, "boardID"), auth.ActorFrom(r.Context())); err != nil {
		return err
	}
	httpx.NoContent(w)
	return nil
}
