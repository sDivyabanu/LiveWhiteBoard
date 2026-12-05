package sharing

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
)

// Handlers exposes sharing over HTTP.
type Handlers struct {
	svc     *Service
	auth    *auth.Service
	limiter *httpx.RateLimiter
}

// NewHandlers creates sharing handlers. limiter throttles token and
// password guessing on the public redemption endpoints.
func NewHandlers(svc *Service, authSvc *auth.Service, limiter *httpx.RateLimiter) *Handlers {
	return &Handlers{svc: svc, auth: authSvc, limiter: limiter}
}

// BoardRoutes is mounted under /api/boards/{boardID}/links.
func (h *Handlers) BoardRoutes() http.Handler {
	r := chi.NewRouter()
	r.Get("/", httpx.H(h.list))
	r.Post("/", httpx.H(h.create))
	r.Patch("/{linkID}", httpx.H(h.update))
	r.Delete("/{linkID}", httpx.H(h.revoke))
	return r
}

// PublicRoutes is mounted under /api/share.
func (h *Handlers) PublicRoutes() http.Handler {
	r := chi.NewRouter()
	r.Use(h.limiter.Middleware("share"))
	r.Post("/inspect", httpx.H(h.inspect))
	r.Post("/redeem", httpx.H(h.redeem))
	return r
}

func (h *Handlers) list(w http.ResponseWriter, r *http.Request) error {
	links, err := h.svc.List(r.Context(), chi.URLParam(r, "boardID"), auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"links": links})
	return nil
}

func (h *Handlers) create(w http.ResponseWriter, r *http.Request) error {
	var in LinkInput
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	out, err := h.svc.Create(r.Context(), chi.URLParam(r, "boardID"), auth.ActorFrom(r.Context()), in)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, out)
	return nil
}

func (h *Handlers) update(w http.ResponseWriter, r *http.Request) error {
	var in LinkInput
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	l, err := h.svc.Update(r.Context(), chi.URLParam(r, "boardID"), chi.URLParam(r, "linkID"), auth.ActorFrom(r.Context()), in)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"link": l})
	return nil
}

func (h *Handlers) revoke(w http.ResponseWriter, r *http.Request) error {
	if err := h.svc.Revoke(r.Context(), chi.URLParam(r, "boardID"), chi.URLParam(r, "linkID"), auth.ActorFrom(r.Context())); err != nil {
		return err
	}
	httpx.NoContent(w)
	return nil
}

type tokenRequest struct {
	Token    string `json:"token"`
	Password string `json:"password,omitempty"`
}

func (h *Handlers) inspect(w http.ResponseWriter, r *http.Request) error {
	var req tokenRequest
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	out, err := h.svc.Inspect(r.Context(), req.Token, auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, out)
	return nil
}

func (h *Handlers) redeem(w http.ResponseWriter, r *http.Request) error {
	var req tokenRequest
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	a := auth.ActorFrom(r.Context())
	if !a.IsUser() {
		if err := h.auth.EnsureGuest(r.Context(), w, &a); err != nil {
			return err
		}
	}
	out, err := h.svc.Redeem(r.Context(), req.Token, req.Password, a)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, out)
	return nil
}
