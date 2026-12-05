// Package sharing implements share links: creation, validation, redemption
// with participant limits, revocation, and connection leases used to enforce
// simultaneous-participant limits.
package sharing

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
)

// LinkInput is the body for creating or updating a link. Pointer fields are
// optional; nil means "not provided".
type LinkInput struct {
	Permission    string  `json:"permission"`
	Label         *string `json:"label,omitempty"`
	ExpiresIn     *string `json:"expiresIn,omitempty"` // "1h", "24h", "7d", "never"
	ExpiresAt     *string `json:"expiresAt,omitempty"` // RFC 3339, custom date/time
	MaxUnique     *int    `json:"maxUnique,omitempty"`
	MaxConcurrent *int    `json:"maxConcurrent,omitempty"`
	Password      *string `json:"password,omitempty"` // "" clears the password on update
	ClearLimits   bool    `json:"clearLimits,omitempty"`
}

// Advanced reports whether the input uses options reserved for registered
// users (anything beyond permission and label).
func (in LinkInput) Advanced() bool {
	return (in.ExpiresIn != nil && *in.ExpiresIn != "never") || in.ExpiresAt != nil ||
		in.MaxUnique != nil || in.MaxConcurrent != nil || (in.Password != nil && *in.Password != "")
}

const maxLimit = 10000

// resolveExpiry converts the expiry options to an absolute time. ok=false
// means no expiry option was provided at all.
func resolveExpiry(in LinkInput, now time.Time) (exp *time.Time, ok bool, err error) {
	if in.ExpiresIn != nil && in.ExpiresAt != nil {
		return nil, false, httpx.BadRequest("invalid_expiry", "Choose either a preset or a custom expiry, not both.")
	}
	if in.ExpiresIn != nil {
		var d time.Duration
		switch *in.ExpiresIn {
		case "1h":
			d = time.Hour
		case "24h":
			d = 24 * time.Hour
		case "7d":
			d = 7 * 24 * time.Hour
		case "never":
			return nil, true, nil
		default:
			return nil, false, httpx.BadRequest("invalid_expiry", "Expiry must be 1h, 24h, 7d, never or a custom date.")
		}
		t := now.Add(d)
		return &t, true, nil
	}
	if in.ExpiresAt != nil {
		t, err := time.Parse(time.RFC3339, *in.ExpiresAt)
		if err != nil {
			return nil, false, httpx.BadRequest("invalid_expiry", "Custom expiry must be an ISO 8601 date-time.")
		}
		if !t.After(now.Add(time.Minute)) {
			return nil, false, httpx.BadRequest("invalid_expiry", "Custom expiry must be in the future.")
		}
		if t.After(now.AddDate(5, 0, 0)) {
			return nil, false, httpx.BadRequest("invalid_expiry", "Custom expiry must be within 5 years.")
		}
		return &t, true, nil
	}
	return nil, false, nil
}

func validateLimit(v *int, name string) error {
	if v != nil && (*v < 1 || *v > maxLimit) {
		return httpx.BadRequest("invalid_limit", name+" must be between 1 and 10000.")
	}
	return nil
}

func cleanLabel(s *string) (string, error) {
	if s == nil {
		return "", nil
	}
	v := strings.Join(strings.Fields(*s), " ")
	if utf8.RuneCountInString(v) > 80 {
		return "", httpx.BadRequest("invalid_label", "Label must be at most 80 characters.")
	}
	return v, nil
}

func validPermission(p string) bool { return p == "read" || p == "write" }
