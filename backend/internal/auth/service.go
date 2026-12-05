package auth

import (
	"context"
	"errors"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/db"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/security"
)

// Cookie names. Both cookies are HTTP-only so page scripts cannot read them.
const (
	SessionCookie  = "lwb_session"
	GuestCookie    = "lwb_gid"
	guestCookieTTL = 365 * 24 * time.Hour
)

// Options configures cookie behaviour.
type Options struct {
	CookieSecure bool
	CookieDomain string
	SessionTTL   time.Duration
}

// Service manages users, sessions and guest identities.
type Service struct {
	pool *pgxpool.Pool
	opts Options
}

// NewService creates an auth service.
func NewService(pool *pgxpool.Pool, opts Options) *Service {
	return &Service{pool: pool, opts: opts}
}

// User is the public view of an account.
type User struct {
	ID          string    `json:"id"`
	Email       string    `json:"email"`
	DisplayName string    `json:"displayName"`
	CreatedAt   time.Time `json:"createdAt"`
}

// Validation errors returned to clients.
var (
	errInvalidEmail = httpx.BadRequest("invalid_email", "Enter a valid email address.")
	errInvalidName  = httpx.BadRequest("invalid_name", "Display name must be 1 to 60 characters.")
	errBadPassword  = httpx.BadRequest("invalid_password", "Password must be 8 to 72 characters.")
	errBadLogin     = &httpx.Error{Status: 401, Code: "invalid_credentials", Message: "Email or password is incorrect."}
	errEmailTaken   = httpx.Conflict("email_taken", "An account with this email already exists.")
)

// NormalizeEmail validates and lower-cases an email address.
func NormalizeEmail(s string) (string, error) {
	s = strings.TrimSpace(s)
	if len(s) > 254 {
		return "", errInvalidEmail
	}
	addr, err := mail.ParseAddress(s)
	if err != nil || addr.Address != s || !strings.Contains(s[strings.LastIndex(s, "@"):], ".") {
		return "", errInvalidEmail
	}
	return strings.ToLower(s), nil
}

// CleanDisplayName trims and validates a display name.
func CleanDisplayName(s string) (string, error) {
	s = strings.Join(strings.Fields(s), " ")
	if n := utf8.RuneCountInString(s); n < 1 || n > 60 {
		return "", errInvalidName
	}
	for _, r := range s {
		if r < 0x20 || r == 0x7f {
			return "", errInvalidName
		}
	}
	return s, nil
}

// Register creates an account and returns it.
func (s *Service) Register(ctx context.Context, email, password, name string) (User, error) {
	email, err := NormalizeEmail(email)
	if err != nil {
		return User{}, err
	}
	name, err = CleanDisplayName(name)
	if err != nil {
		return User{}, err
	}
	hash, err := security.HashPassword(password)
	if err != nil {
		return User{}, errBadPassword
	}
	var u User
	err = s.pool.QueryRow(ctx, `
		INSERT INTO users(email, display_name, password_hash) VALUES ($1, $2, $3)
		RETURNING id, email, display_name, created_at`, email, name, hash,
	).Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt)
	if db.IsUniqueViolation(err) {
		return User{}, errEmailTaken
	}
	return u, err
}

// Authenticate verifies credentials. It takes the same time whether or not
// the email exists, so accounts cannot be enumerated by timing.
func (s *Service) Authenticate(ctx context.Context, email, password string) (User, error) {
	email, err := NormalizeEmail(email)
	if err != nil {
		security.BurnPasswordCheck(password)
		return User{}, errBadLogin
	}
	var u User
	var hash string
	err = s.pool.QueryRow(ctx, `SELECT id, email, display_name, created_at, password_hash FROM users WHERE email=$1`, email).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		security.BurnPasswordCheck(password)
		return User{}, errBadLogin
	}
	if err != nil {
		return User{}, err
	}
	if !security.CheckPassword(hash, password) {
		return User{}, errBadLogin
	}
	return u, nil
}

// StartSession creates a new session row and sets the session cookie. A new
// token is minted on every login, preventing session fixation.
func (s *Service) StartSession(ctx context.Context, w http.ResponseWriter, r *http.Request, userID string) error {
	token := security.NewToken()
	ua := r.UserAgent()
	if len(ua) > 200 {
		ua = ua[:200]
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO sessions(user_id, token_hash, user_agent, expires_at) VALUES ($1, $2, $3, $4)`,
		userID, security.HashToken(token), ua, time.Now().Add(s.opts.SessionTTL))
	if err != nil {
		return err
	}
	s.setCookie(w, SessionCookie, token, s.opts.SessionTTL)
	return nil
}

// EndSession deletes the current session and clears the cookie.
func (s *Service) EndSession(ctx context.Context, w http.ResponseWriter, a Actor) error {
	if a.sessionID != "" {
		if _, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE id=$1`, a.sessionID); err != nil {
			return err
		}
	}
	s.setCookie(w, SessionCookie, "", -1)
	return nil
}

// EnsureGuest returns the actor's guest identity, creating one (and setting
// its cookie) when the browser does not have one yet.
func (s *Service) EnsureGuest(ctx context.Context, w http.ResponseWriter, a *Actor) error {
	if a.GuestID != "" {
		return nil
	}
	token := security.NewToken()
	var id string
	if err := s.pool.QueryRow(ctx, `INSERT INTO guest_identities(token_hash) VALUES ($1) RETURNING id`,
		security.HashToken(token)).Scan(&id); err != nil {
		return err
	}
	s.setCookie(w, GuestCookie, token, guestCookieTTL)
	a.GuestID = id
	return nil
}

// Resolve looks up the session and guest cookies of a request.
func (s *Service) Resolve(ctx context.Context, r *http.Request) (Actor, error) {
	var a Actor
	if c, err := r.Cookie(SessionCookie); err == nil && security.ValidTokenFormat(c.Value) {
		var lastSeen time.Time
		err := s.pool.QueryRow(ctx, `
			SELECT s.id, s.last_seen_at, u.id, u.email, u.display_name
			FROM sessions s JOIN users u ON u.id = s.user_id
			WHERE s.token_hash = $1 AND s.expires_at > now()`, security.HashToken(c.Value),
		).Scan(&a.sessionID, &lastSeen, &a.UserID, &a.Email, &a.DisplayName)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return Actor{}, err
		}
		if err == nil && time.Since(lastSeen) > 10*time.Minute {
			_, _ = s.pool.Exec(ctx, `UPDATE sessions SET last_seen_at = now() WHERE id = $1`, a.sessionID)
		}
	}
	if c, err := r.Cookie(GuestCookie); err == nil && security.ValidTokenFormat(c.Value) {
		var lastSeen time.Time
		err := s.pool.QueryRow(ctx, `SELECT id, last_seen_at FROM guest_identities WHERE token_hash = $1`,
			security.HashToken(c.Value)).Scan(&a.GuestID, &lastSeen)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return Actor{}, err
		}
		if err == nil && time.Since(lastSeen) > time.Hour {
			_, _ = s.pool.Exec(ctx, `UPDATE guest_identities SET last_seen_at = now() WHERE id = $1`, a.GuestID)
		}
	}
	return a, nil
}

// Middleware resolves the Actor for every request.
func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		a, err := s.Resolve(r.Context(), r)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(WithActor(r.Context(), a)))
	})
}

// DeleteExpiredSessions removes sessions past their expiry.
func (s *Service) DeleteExpiredSessions(ctx context.Context) (int64, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= now()`)
	return tag.RowsAffected(), err
}

func (s *Service) setCookie(w http.ResponseWriter, name, value string, ttl time.Duration) {
	c := &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		Domain:   s.opts.CookieDomain,
		HttpOnly: true,
		Secure:   s.opts.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	}
	if ttl < 0 {
		c.MaxAge = -1
	} else {
		c.MaxAge = int(ttl.Seconds())
	}
	http.SetCookie(w, c)
}
