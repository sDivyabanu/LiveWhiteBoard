// Package auth implements registered-user sessions and anonymous guest
// identities, and resolves the Actor behind every request.
package auth

import (
	"context"
	"net/http"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
)

// Actor is whoever is making a request. Either, both or neither of UserID
// and GuestID may be set: a logged-in user can also carry a guest identity
// cookie from before they signed up.
type Actor struct {
	UserID      string
	Email       string
	DisplayName string
	GuestID     string
	sessionID   string
}

// IsUser reports whether the request carries a valid login session.
func (a Actor) IsUser() bool { return a.UserID != "" }

// ParticipantKey identifies the actor for membership and usage counting.
// Registered users are always counted by account, so the same person on two
// devices consumes a single unique-participant slot.
func (a Actor) ParticipantKey() string {
	if a.UserID != "" {
		return "u:" + a.UserID
	}
	if a.GuestID != "" {
		return "g:" + a.GuestID
	}
	return ""
}

type ctxKey struct{}

// WithActor stores an actor in ctx.
func WithActor(ctx context.Context, a Actor) context.Context {
	return context.WithValue(ctx, ctxKey{}, a)
}

// ActorFrom returns the actor resolved by the middleware.
func ActorFrom(ctx context.Context) Actor {
	a, _ := ctx.Value(ctxKey{}).(Actor)
	return a
}

// RequireUser rejects requests without a login session.
func RequireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !ActorFrom(r.Context()).IsUser() {
			httpx.WriteError(w, r, httpx.Unauthorized("Please sign in to continue."))
			return
		}
		next.ServeHTTP(w, r)
	})
}
