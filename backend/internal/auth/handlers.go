package auth

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
)

// Routes mounts /api/auth endpoints. limiter guards credential endpoints
// against brute force.
func (s *Service) Routes(limiter *httpx.RateLimiter) http.Handler {
	r := chi.NewRouter()
	r.With(limiter.Middleware("auth")).Post("/register", httpx.H(s.handleRegister))
	r.With(limiter.Middleware("auth")).Post("/login", httpx.H(s.handleLogin))
	r.Post("/logout", httpx.H(s.handleLogout))
	r.Get("/me", httpx.H(s.handleMe))
	return r
}

type registerRequest struct {
	Email       string `json:"email"`
	Password    string `json:"password"`
	DisplayName string `json:"displayName"`
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type meResponse struct {
	User     *User `json:"user"`
	HasGuest bool  `json:"hasGuestIdentity"`
}

func (s *Service) handleRegister(w http.ResponseWriter, r *http.Request) error {
	var req registerRequest
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	u, err := s.Register(r.Context(), req.Email, req.Password, req.DisplayName)
	if err != nil {
		return err
	}
	if err := s.StartSession(r.Context(), w, r, u.ID); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusCreated, meResponse{User: &u, HasGuest: ActorFrom(r.Context()).GuestID != ""})
	return nil
}

func (s *Service) handleLogin(w http.ResponseWriter, r *http.Request) error {
	var req loginRequest
	if err := httpx.Decode(r, &req); err != nil {
		return err
	}
	u, err := s.Authenticate(r.Context(), req.Email, req.Password)
	if err != nil {
		return err
	}
	// Replace any previous session of this browser.
	if err := s.EndSession(r.Context(), w, ActorFrom(r.Context())); err != nil {
		return err
	}
	if err := s.StartSession(r.Context(), w, r, u.ID); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, meResponse{User: &u, HasGuest: ActorFrom(r.Context()).GuestID != ""})
	return nil
}

func (s *Service) handleLogout(w http.ResponseWriter, r *http.Request) error {
	if err := s.EndSession(r.Context(), w, ActorFrom(r.Context())); err != nil {
		return err
	}
	httpx.NoContent(w)
	return nil
}

func (s *Service) handleMe(w http.ResponseWriter, r *http.Request) error {
	a := ActorFrom(r.Context())
	resp := meResponse{HasGuest: a.GuestID != ""}
	if a.IsUser() {
		var u User
		err := s.pool.QueryRow(r.Context(), `SELECT id, email, display_name, created_at FROM users WHERE id=$1`, a.UserID).
			Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt)
		if err != nil {
			return err
		}
		resp.User = &u
	}
	httpx.JSON(w, http.StatusOK, resp)
	return nil
}
