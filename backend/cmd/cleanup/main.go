// Command cleanup runs one guest-board cleanup pass and exits. Schedule it
// with a cron job (e.g. Render Cron Job) in addition to, or instead of, the
// in-process cleanup loop.
package main

import (
	"context"
	"log/slog"
	"os"
	"time"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/cleanup"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/config"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/db"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	cfg, err := config.Load()
	if err != nil {
		slog.Error("config", "err", err)
		os.Exit(1)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	pool, err := db.Connect(ctx, cfg.DatabaseURL, cfg.DatabaseSimpleProtocol)
	if err != nil {
		slog.Error("database", "err", err)
		os.Exit(1)
	}
	defer pool.Close()
	res, err := cleanup.Run(ctx, pool, liveblocks.Rooms{C: liveblocks.New(cfg.LiveblocksBaseURL, cfg.LiveblocksSecretKey)})
	if err != nil {
		slog.Error("cleanup failed", "err", err)
		os.Exit(1)
	}
	slog.Info("cleanup complete", "boards_deleted", res.BoardsDeleted, "rooms_failed", res.RoomsFailed,
		"sessions_deleted", res.SessionsDeleted, "leases_deleted", res.LeasesDeleted, "guests_deleted", res.GuestsDeleted)
}
