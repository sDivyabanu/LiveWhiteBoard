// Package security provides credential primitives: random tokens, token
// hashing and password hashing.
package security

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"math/big"
	"strings"

	"golang.org/x/crypto/bcrypt"
)

// TokenBytes is the entropy of every bearer credential (256 bits).
const TokenBytes = 32

// NewToken returns a URL-safe random token with 256 bits of entropy.
func NewToken() string {
	b := make([]byte, TokenBytes)
	if _, err := rand.Read(b); err != nil {
		panic("crypto/rand failed: " + err.Error())
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// HashToken returns the SHA-256 digest of a high-entropy token. A fast hash
// is appropriate here because tokens are random, not user-chosen.
func HashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// EqualHash compares two digests in constant time.
func EqualHash(a, b []byte) bool {
	return len(a) == len(b) && subtle.ConstantTimeCompare(a, b) == 1
}

// ValidTokenFormat checks that s looks like a token from NewToken, so that
// garbage input is rejected before touching the database.
func ValidTokenFormat(s string) bool {
	if len(s) != 43 {
		return false
	}
	_, err := base64.RawURLEncoding.DecodeString(s)
	return err == nil
}

const idAlphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"

// NewBoardID returns a random 12-character board id. Board ids are public
// identifiers, never credentials; they are random only to avoid enumeration.
func NewBoardID() string {
	var sb strings.Builder
	max := big.NewInt(int64(len(idAlphabet)))
	for i := 0; i < 12; i++ {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			panic("crypto/rand failed: " + err.Error())
		}
		sb.WriteByte(idAlphabet[n.Int64()])
	}
	return sb.String()
}

// Password hashing uses bcrypt (cost 12). Inputs longer than 72 bytes are
// rejected rather than silently truncated.
const (
	MinPasswordLen = 8
	MaxPasswordLen = 72
	bcryptCost     = 12
)

// ErrPasswordLength is returned for passwords outside the allowed length.
var ErrPasswordLength = errors.New("password must be between 8 and 72 bytes")

// HashPassword hashes a password for storage.
func HashPassword(pw string) (string, error) {
	if len(pw) < MinPasswordLen || len(pw) > MaxPasswordLen {
		return "", ErrPasswordLength
	}
	h, err := bcrypt.GenerateFromPassword([]byte(pw), bcryptCost)
	if err != nil {
		return "", err
	}
	return string(h), nil
}

// HashLinkPassword hashes a share-link password. Link passwords may be short
// (minimum 4) because they are rate limited and combined with a token.
func HashLinkPassword(pw string) (string, error) {
	if len(pw) < 4 || len(pw) > MaxPasswordLen {
		return "", errors.New("link password must be between 4 and 72 bytes")
	}
	h, err := bcrypt.GenerateFromPassword([]byte(pw), bcryptCost)
	return string(h), err
}

// CheckPassword reports whether pw matches the stored hash.
func CheckPassword(hash, pw string) bool {
	if len(pw) > MaxPasswordLen {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

// dummyHash is compared against when a user does not exist, so login timing
// does not reveal which emails are registered.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("timing-equalizer"), bcryptCost)

// BurnPasswordCheck performs a bcrypt comparison with no meaningful result.
func BurnPasswordCheck(pw string) {
	_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(pw))
}
