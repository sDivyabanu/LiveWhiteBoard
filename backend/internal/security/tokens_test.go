package security

import (
	"strings"
	"testing"
)

func TestNewTokenIsRandomAndWellFormed(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 1000; i++ {
		tok := NewToken()
		if !ValidTokenFormat(tok) {
			t.Fatalf("token %q has invalid format", tok)
		}
		if seen[tok] {
			t.Fatal("duplicate token generated")
		}
		seen[tok] = true
	}
}

func TestValidTokenFormatRejectsGarbage(t *testing.T) {
	for _, s := range []string{"", "abc", strings.Repeat("a", 44), strings.Repeat("!", 43)} {
		if ValidTokenFormat(s) {
			t.Errorf("%q should be invalid", s)
		}
	}
}

func TestHashTokenDeterministicAndDistinct(t *testing.T) {
	a, b := NewToken(), NewToken()
	if !EqualHash(HashToken(a), HashToken(a)) {
		t.Fatal("hash must be deterministic")
	}
	if EqualHash(HashToken(a), HashToken(b)) {
		t.Fatal("different tokens must hash differently")
	}
	if strings.Contains(string(HashToken(a)), a) {
		t.Fatal("hash must not contain the token")
	}
}

func TestBoardIDFormat(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 1000; i++ {
		id := NewBoardID()
		if len(id) != 12 || seen[id] {
			t.Fatalf("bad or duplicate id %q", id)
		}
		seen[id] = true
	}
}

func TestPasswordHashing(t *testing.T) {
	h, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if h == "correct horse battery" || !strings.HasPrefix(h, "$2") {
		t.Fatal("password must be stored as a bcrypt hash")
	}
	if !CheckPassword(h, "correct horse battery") {
		t.Fatal("correct password rejected")
	}
	if CheckPassword(h, "wrong password") {
		t.Fatal("wrong password accepted")
	}
}

func TestPasswordLengthLimits(t *testing.T) {
	if _, err := HashPassword("short"); err == nil {
		t.Error("short password accepted")
	}
	if _, err := HashPassword(strings.Repeat("x", 73)); err == nil {
		t.Error("over-long password accepted (bcrypt would truncate it)")
	}
	if _, err := HashLinkPassword("abc"); err == nil {
		t.Error("3-char link password accepted")
	}
}
