// Package app wires configuration, storage and HTTP modules into one router.
package app

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/boards"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/cleanup"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/collab"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/config"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/persistence"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/sharing"
)

// App holds the long-lived dependencies of the server.
type App struct {
	cfg  config.Config
	pool *pgxpool.Pool

	auth    *auth.Service
	boards  *boards.Service
	rooms   boards.Rooms
	share   *sharing.Service
	lb      *liveblocks.Client
	collab  *collab.Service
	persist *persistence.Service

	generalLimiter *httpx.RateLimiter
	authLimiter    *httpx.RateLimiter
	createLimiter  *httpx.RateLimiter
	shareLimiter   *httpx.RateLimiter
}

// New builds an App. lb is the Liveblocks REST client (it may be
// unconfigured, in which case real-time endpoints answer 503).
func New(cfg config.Config, pool *pgxpool.Pool, lb *liveblocks.Client) *App {
	a := &App{
		cfg:  cfg,
		pool: pool,
		auth: auth.NewService(pool, auth.Options{
			CookieSecure: cfg.CookieSecure,
			CookieDomain: cfg.CookieDomain,
			SessionTTL:   cfg.SessionTTL,
		}),
		generalLimiter: httpx.NewRateLimiter(600, 120),
		authLimiter:    httpx.NewRateLimiter(10, 10),
		createLimiter:  httpx.NewRateLimiter(30, 10),
		shareLimiter:   httpx.NewRateLimiter(20, 10),
	}
	a.lb = lb
	a.rooms = liveblocks.Rooms{C: lb}
	a.boards = boards.NewService(pool, a.rooms, cfg.GuestBoardTTL)
	a.share = sharing.NewService(pool, a.boards, cfg.PublicAppURL, cfg.LeaseTTL)
	a.collab = collab.NewService(lb, a.share, a.boards)
	a.persist = persistence.NewService(pool, lb, a.boards, persistence.Options{
		MinInterval: cfg.SnapshotEvery,
		Keep:        cfg.SnapshotsKept,
		MaxBytes:    cfg.MaxSnapshotLen,
	})
	return a
}

// Router returns the HTTP handler for the whole API.
func (a *App) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(httpx.RequestIDMiddleware)
	r.Use(httpx.ClientIPMiddleware(a.cfg.TrustedProxyHops))
	r.Use(middleware.Recoverer)
	r.Use(httpx.Logger)
	r.Use(httpx.SecurityHeaders(a.cfg.IsProduction()))
	r.Use(httpx.CORS(a.cfg.AllowedOrigins))

	r.Get("/healthz", a.health)

	r.Route("/api", func(api chi.Router) {
		api.Use(a.generalLimiter.Middleware("api"))
		api.Use(httpx.CSRF(a.cfg.AllowedOrigins))
		api.Use(httpx.BodyLimit(a.cfg.MaxBodyBytes))
		api.Use(a.auth.Middleware)
		api.Get("/health", a.health)
		api.Mount("/auth", a.auth.Routes(a.authLimiter))
		shareHandlers := sharing.NewHandlers(a.share, a.auth, a.shareLimiter)
		api.Mount("/boards", boards.NewHandlers(a.boards, a.auth, a.createLimiter).Routes(map[string]http.Handler{
			"/links":     shareHandlers.BoardRoutes(),
			"/presence":  a.collab.BoardRoutes(),
			"/snapshots": a.persist.Routes(),
		}))
		api.Mount("/liveblocks", a.collab.Routes())
		api.Mount("/share", shareHandlers.PublicRoutes())
	})

	r.NotFound(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, httpx.NotFound("Not found."))
	})
	r.MethodNotAllowed(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, &httpx.Error{Status: 405, Code: "method_not_allowed", Message: "Method not allowed."})
	})
	return r
}

func (a *App) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := a.pool.Ping(ctx); err != nil {
		httpx.JSON(w, http.StatusServiceUnavailable, map[string]any{"status": "degraded", "database": "unreachable"})
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"status":     "ok",
		"database":   "ok",
		"liveblocks": a.lb.Configured(),
	})
}

// RunCleanup runs one guest-board cleanup pass.
func (a *App) RunCleanup(ctx context.Context) (cleanup.Result, error) {
	return cleanup.Run(ctx, a.pool, a.rooms)
}

// RunBackgroundJobs runs periodic maintenance until ctx is cancelled.
func (a *App) RunBackgroundJobs(ctx context.Context) {
	t := time.NewTicker(5 * time.Minute)
	defer t.Stop()
	c := time.NewTicker(a.cfg.CleanupEvery)
	defer c.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.C:
			res, err := a.RunCleanup(ctx)
			if err != nil {
				slog.Error("cleanup", "err", err)
			} else if res.BoardsDeleted > 0 || res.RoomsFailed > 0 {
				slog.Info("cleanup", "boards_deleted", res.BoardsDeleted, "rooms_failed", res.RoomsFailed)
			}
		case <-t.C:
			a.generalLimiter.Sweep()
			a.authLimiter.Sweep()
			a.createLimiter.Sweep()
			a.shareLimiter.Sweep()
			if _, err := a.share.PurgeExpiredLeases(ctx); err != nil {
				slog.Error("purge leases", "err", err)
			}
			if _, err := a.auth.DeleteExpiredSessions(ctx); err != nil {
				slog.Error("delete expired sessions", "err", err)
			}
		}
	}
}
