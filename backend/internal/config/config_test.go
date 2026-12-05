package config

import (
	"testing"
	"time"
)

func TestLoadDefaults(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://localhost/test")
	t.Setenv("APP_ENV", "")
	t.Setenv("LIVEBLOCKS_SECRET_KEY", "")
	c, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if c.GuestBoardTTL != 24*time.Hour {
		t.Errorf("guest TTL = %v, want 24h", c.GuestBoardTTL)
	}
	if c.CookieSecure {
		t.Error("cookies should not default to Secure in development")
	}
	if len(c.AllowedOrigins) != 1 || c.AllowedOrigins[0] != "http://localhost:5173" {
		t.Errorf("origins = %v", c.AllowedOrigins)
	}
}

func TestLoadRequiresDatabaseURL(t *testing.T) {
	t.Setenv("DATABASE_URL", "")
	if _, err := Load(); err == nil {
		t.Fatal("expected error without DATABASE_URL")
	}
}

func TestProductionRequiresSecrets(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://localhost/test")
	t.Setenv("APP_ENV", "production")
	t.Setenv("LIVEBLOCKS_SECRET_KEY", "")
	t.Setenv("COOKIE_SECURE", "false")
	t.Setenv("CORS_ALLOWED_ORIGINS", "*")
	if _, err := Load(); err == nil {
		t.Fatal("expected production validation errors")
	}
}

func TestRejectsPublicKeyAsSecret(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://localhost/test")
	t.Setenv("LIVEBLOCKS_SECRET_KEY", "pk_dev_abc")
	if _, err := Load(); err == nil {
		t.Fatal("expected error for a public key in LIVEBLOCKS_SECRET_KEY")
	}
}

func TestCustomGuestTTL(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://localhost/test")
	t.Setenv("LIVEBLOCKS_SECRET_KEY", "")
	t.Setenv("GUEST_BOARD_TTL", "48h")
	t.Setenv("CORS_ALLOWED_ORIGINS", "https://a.example, https://b.example/")
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.GuestBoardTTL != 48*time.Hour {
		t.Errorf("TTL = %v", c.GuestBoardTTL)
	}
	if c.AllowedOrigins[1] != "https://b.example" {
		t.Errorf("trailing slash not trimmed: %v", c.AllowedOrigins)
	}
}
