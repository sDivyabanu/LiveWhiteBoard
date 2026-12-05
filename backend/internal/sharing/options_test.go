package sharing

import (
	"testing"
	"time"
)

func ptr[T any](v T) *T { return &v }

func TestResolveExpiryPresets(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	cases := map[string]time.Duration{"1h": time.Hour, "24h": 24 * time.Hour, "7d": 7 * 24 * time.Hour}
	for in, d := range cases {
		exp, ok, err := resolveExpiry(LinkInput{ExpiresIn: ptr(in)}, now)
		if err != nil || !ok || exp == nil || !exp.Equal(now.Add(d)) {
			t.Errorf("%s: got %v %v %v", in, exp, ok, err)
		}
	}
	exp, ok, err := resolveExpiry(LinkInput{ExpiresIn: ptr("never")}, now)
	if err != nil || !ok || exp != nil {
		t.Errorf("never: %v %v %v", exp, ok, err)
	}
	if _, _, err := resolveExpiry(LinkInput{ExpiresIn: ptr("3w")}, now); err == nil {
		t.Error("unknown preset accepted")
	}
	if _, ok, _ := resolveExpiry(LinkInput{}, now); ok {
		t.Error("absent expiry should report ok=false")
	}
}

func TestResolveExpiryCustom(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	exp, _, err := resolveExpiry(LinkInput{ExpiresAt: ptr("2026-01-03T09:30:00Z")}, now)
	if err != nil || exp.Hour() != 9 {
		t.Fatalf("custom: %v %v", exp, err)
	}
	for _, bad := range []string{"2025-12-31T00:00:00Z", "tomorrow", "2040-01-01T00:00:00Z"} {
		if _, _, err := resolveExpiry(LinkInput{ExpiresAt: ptr(bad)}, now); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
	if _, _, err := resolveExpiry(LinkInput{ExpiresIn: ptr("1h"), ExpiresAt: ptr("2026-01-03T09:30:00Z")}, now); err == nil {
		t.Error("both preset and custom accepted")
	}
}

func TestAdvancedDetection(t *testing.T) {
	if (LinkInput{Permission: "write", Label: ptr("team")}).Advanced() {
		t.Error("permission + label is basic sharing")
	}
	if (LinkInput{ExpiresIn: ptr("never")}).Advanced() {
		t.Error("explicit no-expiry is basic")
	}
	for _, in := range []LinkInput{
		{ExpiresIn: ptr("1h")}, {MaxUnique: ptr(5)}, {MaxConcurrent: ptr(2)}, {Password: ptr("pw12")},
	} {
		if !in.Advanced() {
			t.Errorf("%+v should be advanced", in)
		}
	}
}

func TestValidateLimit(t *testing.T) {
	for _, v := range []int{0, -1, 10001} {
		if validateLimit(ptr(v), "x") == nil {
			t.Errorf("%d accepted", v)
		}
	}
	if validateLimit(ptr(50), "x") != nil || validateLimit(nil, "x") != nil {
		t.Error("valid limit rejected")
	}
}
