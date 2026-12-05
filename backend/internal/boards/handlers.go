package boards

import (
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
)

// Handlers exposes the board service over HTTP.
type Handlers struct {
	svc     *Service
	auth    *auth.Service
	limiter *httpx.RateLimiter
}

// NewHandlers creates board HTTP handlers. createLimiter throttles board
// creation and recovery attempts per IP.
func NewHandlers(svc *Service, authSvc *auth.Service, createLimiter *httpx.RateLimiter) *Handlers {
	return &Handlers{svc: svc, auth: authSvc, limiter: createLimiter}
}

// Routes mounts /api/boards. sub mounts additional per-board routers (for
// example "/links") under /api/boards/{boardID}.
func (h *Handlers) Routes(sub map[string]http.Handler) http.Handler {
	r := chi.NewRouter()
	r.With(h.limiter.Middleware("board-create")).Post("/", httpx.H(h.create))
	r.With(auth.RequireUser).Get("/", httpx.H(h.list))
	r.Route("/{boardID}", func(r chi.Router) {
		r.Get("/", httpx.H(h.get))
		r.Patch("/", httpx.H(h.rename))
		r.Delete("/", httpx.H(h.delete))
		r.Post("/claim", httpx.H(h.claim))
		r.With(h.limiter.Middleware("board-recover")).Post("/recover", httpx.H(h.recover))
		r.Post("/recovery-key", httpx.H(h.rotateKey))
		r.Get("/members", httpx.H(h.members))
		r.Post("/collaborators", httpx.H(h.addCollaborator))
		r.Delete("/members/{memberID}", httpx.H(h.removeMember))
		r.Post("/transfer", httpx.H(h.transfer))
		r.Get("/activity", httpx.H(h.activity))
		for path, handler := range sub {
			r.Mount(path, handler)
		}
	})
	return r
}

func boardID(r *http.Request) string { return chi.URLParam(r, "boardID") }

func (h *Handlers) create(w http.ResponseWriter, r *http.Request) error {
	var req struct {
		Title string `json:"title"`
	}
	if r.ContentLength != 0 {
		if err := httpx.Decode(r, &req); err != nil {
			return err
		}
	}
	a := auth.ActorFrom(r.Context())
	if !a.IsUser() {
		// Guests need a browser identity: it is their ownership credential.
		if err := h.auth.EnsureGuest(r.Context(), w, &a); err != nil {
			return err
		}
	}
	out, err := h.svc.Create(r.Context(), a, req.Title)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, out)
	return nil
}

func (h *Handlers) list(w http.ResponseWriter, r *http.Request) error {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	boards, err := h.svc.ListForUser(r.Context(), auth.ActorFrom(r.Context()).UserID, r.URL.Query().Get("q"), limit)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"boards": boards})
	return nil
}

func (h *Handlers) get(w http.ResponseWriter, r *http.Request) error {
	b, err := h.svc.Access(r.Context(), boardID(r), auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"board": b})
	return nil
}

func (h *Handlers) rename(w http.ResponseWriter, r *http.Request) error {
	var req struct {
		Title string `json:"title"`
	}
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	b, err := h.svc.Rename(r.Context(), boardID(r), auth.ActorFrom(r.Context()), req.Title)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"board": b})
	return nil
}

func (h *Handlers) delete(w http.ResponseWriter, r *http.Request) error {
	if err := h.svc.Delete(r.Context(), boardID(r), auth.ActorFrom(r.Context())); err != nil {
		return err
	}
	httpx.NoContent(w)
	return nil
}

type keyRequest struct {
	RecoveryKey string `json:"recoveryKey"`
}

func (h *Handlers) claim(w http.ResponseWriter, r *http.Request) error {
	var req keyRequest
	if r.ContentLength != 0 {
		if err := httpx.Decode(r, &req); err != nil {
			return err
		}
	}
	b, err := h.svc.Claim(r.Context(), boardID(r), auth.ActorFrom(r.Context()), req.RecoveryKey)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"board": b})
	return nil
}

func (h *Handlers) recover(w http.ResponseWriter, r *http.Request) error {
	var req keyRequest
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	a := auth.ActorFrom(r.Context())
	if err := h.auth.EnsureGuest(r.Context(), w, &a); err != nil {
		return err
	}
	out, err := h.svc.Recover(r.Context(), boardID(r), a, req.RecoveryKey)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, out)
	return nil
}

func (h *Handlers) rotateKey(w http.ResponseWriter, r *http.Request) error {
	key, err := h.svc.RotateRecoveryKey(r.Context(), boardID(r), auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"recoveryKey": key})
	return nil
}

func (h *Handlers) members(w http.ResponseWriter, r *http.Request) error {
	m, err := h.svc.Members(r.Context(), boardID(r), auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"members": m})
	return nil
}

func (h *Handlers) addCollaborator(w http.ResponseWriter, r *http.Request) error {
	var req struct {
		Email      string `json:"email"`
		Permission string `json:"permission"`
	}
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	m, err := h.svc.AddCollaborator(r.Context(), boardID(r), auth.ActorFrom(r.Context()), req.Email, req.Permission)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"member": m})
	return nil
}

func (h *Handlers) removeMember(w http.ResponseWriter, r *http.Request) error {
	if err := h.svc.RemoveMember(r.Context(), boardID(r), auth.ActorFrom(r.Context()), chi.URLParam(r, "memberID")); err != nil {
		return err
	}
	httpx.NoContent(w)
	return nil
}

func (h *Handlers) transfer(w http.ResponseWriter, r *http.Request) error {
	var req struct {
		Email string `json:"email"`
	}
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	b, err := h.svc.TransferOwnership(r.Context(), boardID(r), auth.ActorFrom(r.Context()), req.Email)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"board": b})
	return nil
}

func (h *Handlers) activity(w http.ResponseWriter, r *http.Request) error {
	list, err := h.svc.ActivityLog(r.Context(), boardID(r), auth.ActorFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"activity": list})
	return nil
}
