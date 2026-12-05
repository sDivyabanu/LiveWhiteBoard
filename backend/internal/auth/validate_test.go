package auth

import "testing"

func TestNormalizeEmail(t *testing.T) {
	good := map[string]string{
		"Ada@Example.com":     "ada@example.com",
		"  bob@example.org  ": "bob@example.org",
	}
	for in, want := range good {
		got, err := NormalizeEmail(in)
		if err != nil || got != want {
			t.Errorf("NormalizeEmail(%q) = %q, %v", in, got, err)
		}
	}
	for _, bad := range []string{"", "nope", "a@b", "Ada <ada@example.com>", "a@@example.com"} {
		if _, err := NormalizeEmail(bad); err == nil {
			t.Errorf("NormalizeEmail(%q) should fail", bad)
		}
	}
}

func TestCleanDisplayName(t *testing.T) {
	if got, err := CleanDisplayName("  Ada   Lovelace "); err != nil || got != "Ada Lovelace" {
		t.Errorf("got %q %v", got, err)
	}
	for _, bad := range []string{"", "   ", "a\x00b", string(make([]rune, 61))} {
		if _, err := CleanDisplayName(bad); err == nil {
			t.Errorf("CleanDisplayName(%q) should fail", bad)
		}
	}
}

func TestParticipantKeyPrefersAccount(t *testing.T) {
	a := Actor{UserID: "11111111-1111-1111-1111-111111111111", GuestID: "22222222-2222-2222-2222-222222222222"}
	if a.ParticipantKey() != "u:11111111-1111-1111-1111-111111111111" {
		t.Fatal("registered users must be counted by account")
	}
	if (Actor{}).ParticipantKey() != "" {
		t.Fatal("anonymous actor without identity has no key")
	}
}
