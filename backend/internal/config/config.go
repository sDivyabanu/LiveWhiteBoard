// Package config loads runtime configuration from environment variables.
package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config is the complete backend configuration.
type Config struct {
	Env  string // "development" or "production"
	Port string

	DatabaseURL            string
	DatabaseSimpleProtocol bool // required behind PgBouncer transaction pooling

	// LiveblocksSecretKey is only ever read here and passed to the Liveblocks
	// client. It must never be logged or returned in a response.
	LiveblocksSecretKey string
	LiveblocksBaseURL   string

	// AllowedOrigins is the CORS allow-list (exact origins).
	AllowedOrigins []string
	// PublicAppURL is the frontend origin used to build share links.
	PublicAppURL string

	CookieSecure     bool
	CookieDomain     string
	SessionTTL       time.Duration
	GuestBoardTTL    time.Duration
	CleanupEvery     time.Duration
	LeaseTTL         time.Duration
	SnapshotEvery    time.Duration
	SnapshotsKept    int
	TrustedProxyHops int
	RunMigrations    bool
	MaxBodyBytes     int64
	MaxSnapshotLen   int64
}

// IsProduction reports whether the server runs in production mode.
func (c Config) IsProduction() bool { return c.Env == "production" }

// Load reads configuration from the environment and validates it.
func Load() (Config, error) {
	c := Config{
		Env:                    get("APP_ENV", "development"),
		Port:                   get("PORT", "8080"),
		DatabaseURL:            os.Getenv("DATABASE_URL"),
		DatabaseSimpleProtocol: getBool("DATABASE_SIMPLE_PROTOCOL", false),
		LiveblocksSecretKey:    strings.TrimSpace(os.Getenv("LIVEBLOCKS_SECRET_KEY")),
		LiveblocksBaseURL:      get("LIVEBLOCKS_API_URL", "https://api.liveblocks.io"),
		AllowedOrigins:         splitList(get("CORS_ALLOWED_ORIGINS", "http://localhost:5173")),
		PublicAppURL:           strings.TrimRight(get("PUBLIC_APP_URL", "http://localhost:5173"), "/"),
		CookieDomain:           os.Getenv("COOKIE_DOMAIN"),
		TrustedProxyHops:       getInt("TRUSTED_PROXY_HOPS", 0),
		RunMigrations:          getBool("RUN_MIGRATIONS", true),
		MaxBodyBytes:           int64(getInt("MAX_BODY_BYTES", 64*1024)),
		MaxSnapshotLen:         int64(getInt("MAX_SNAPSHOT_BYTES", 8*1024*1024)),
		SnapshotsKept:          getInt("SNAPSHOTS_KEPT", 50),
	}
	var err error
	var errs []error
	if c.SessionTTL, err = getDuration("SESSION_TTL", 30*24*time.Hour); err != nil {
		errs = append(errs, err)
	}
	if c.GuestBoardTTL, err = getDuration("GUEST_BOARD_TTL", 24*time.Hour); err != nil {
		errs = append(errs, err)
	}
	if c.CleanupEvery, err = getDuration("CLEANUP_INTERVAL", 10*time.Minute); err != nil {
		errs = append(errs, err)
	}
	if c.LeaseTTL, err = getDuration("CONNECTION_LEASE_TTL", 90*time.Second); err != nil {
		errs = append(errs, err)
	}
	if c.SnapshotEvery, err = getDuration("SNAPSHOT_MIN_INTERVAL", 10*time.Second); err != nil {
		errs = append(errs, err)
	}
	c.CookieSecure = getBool("COOKIE_SECURE", c.IsProduction())

	if c.Env != "development" && c.Env != "production" && c.Env != "test" {
		errs = append(errs, fmt.Errorf("APP_ENV must be development, production or test"))
	}
	if c.DatabaseURL == "" {
		errs = append(errs, errors.New("DATABASE_URL is required"))
	}
	if c.IsProduction() {
		if c.LiveblocksSecretKey == "" {
			errs = append(errs, errors.New("LIVEBLOCKS_SECRET_KEY is required in production"))
		}
		if !c.CookieSecure {
			errs = append(errs, errors.New("COOKIE_SECURE must be true in production"))
		}
		for _, o := range c.AllowedOrigins {
			if o == "*" {
				errs = append(errs, errors.New("CORS_ALLOWED_ORIGINS must not contain * in production"))
			}
		}
	}
	if c.LiveblocksSecretKey != "" && !strings.HasPrefix(c.LiveblocksSecretKey, "sk_") {
		errs = append(errs, errors.New("LIVEBLOCKS_SECRET_KEY must be a secret key (sk_...)"))
	}
	if c.GuestBoardTTL < time.Minute {
		errs = append(errs, errors.New("GUEST_BOARD_TTL must be at least 1m"))
	}
	return c, errors.Join(errs...)
}

func get(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func getBool(key string, def bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return def
	}
	return b
}

func getInt(key string, def int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}

func getDuration(key string, def time.Duration) (time.Duration, error) {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def, nil
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return 0, fmt.Errorf("%s: %w", key, err)
	}
	return d, nil
}

func splitList(v string) []string {
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimRight(strings.TrimSpace(p), "/"); p != "" {
			out = append(out, p)
		}
	}
	return out
}
