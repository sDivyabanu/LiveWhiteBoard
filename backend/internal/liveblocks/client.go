// Package liveblocks is a minimal client for the Liveblocks REST API (v2).
//
// The secret key is only ever placed in the Authorization header of
// outgoing requests; it is never logged or returned.
package liveblocks

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Permission sets for access tokens.
//
// Read-only participants get room:read plus room:presence:write: they can
// load and follow the Yjs document and broadcast their own cursor/presence,
// but the Liveblocks server rejects any document (storage/Yjs) write from
// them. Read-only enforcement therefore does not depend on the UI.
var (
	PermWrite = []string{"room:write"}
	PermRead  = []string{"room:read", "room:presence:write"}
)

// RoomPrefix namespaces LiveWhiteBoard rooms inside a Liveblocks project.
const RoomPrefix = "lwb-"

// RoomID returns the Liveblocks room id of a board.
func RoomID(boardID string) string { return RoomPrefix + boardID }

// BoardID extracts a board id from a room id.
func BoardID(roomID string) (string, bool) {
	if !strings.HasPrefix(roomID, RoomPrefix) {
		return "", false
	}
	return strings.TrimPrefix(roomID, RoomPrefix), true
}

// ErrNotConfigured is returned when no secret key is set.
var ErrNotConfigured = errors.New("liveblocks secret key not configured")

// Client talks to the Liveblocks REST API.
type Client struct {
	baseURL string
	secret  string
	http    *http.Client
}

// New creates a client. An empty secret yields a client whose calls fail
// with ErrNotConfigured.
func New(baseURL, secret string) *Client {
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		secret:  secret,
		http:    &http.Client{Timeout: 15 * time.Second},
	}
}

// Configured reports whether a secret key is available.
func (c *Client) Configured() bool { return c != nil && c.secret != "" }

// APIError is a non-2xx response from Liveblocks.
type APIError struct {
	Status int
	Body   string
}

func (e *APIError) Error() string {
	return fmt.Sprintf("liveblocks: HTTP %d: %s", e.Status, e.Body)
}

func (c *Client) do(ctx context.Context, method, path string, contentType string, body io.Reader) ([]byte, int, error) {
	if !c.Configured() {
		return nil, 0, ErrNotConfigured
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+c.secret)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("liveblocks %s %s: %w", method, path, err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return nil, res.StatusCode, err
	}
	if res.StatusCode >= 300 {
		msg := string(b)
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return b, res.StatusCode, &APIError{Status: res.StatusCode, Body: msg}
	}
	return b, res.StatusCode, nil
}

func (c *Client) postJSON(ctx context.Context, path string, v any) ([]byte, error) {
	payload, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	b, _, err := c.do(ctx, http.MethodPost, path, "application/json", bytes.NewReader(payload))
	return b, err
}

// UserInfo is shown to other participants (name, color).
type UserInfo struct {
	Name  string `json:"name"`
	Color string `json:"color"`
	Role  string `json:"role"`
}

// AuthorizeUser issues an access token for one room with the given
// permissions (POST /v2/authorize-user).
func (c *Client) AuthorizeUser(ctx context.Context, userID string, info UserInfo, roomID string, perms []string) (string, error) {
	b, err := c.postJSON(ctx, "/v2/authorize-user", map[string]any{
		"userId":      userID,
		"userInfo":    info,
		"permissions": map[string][]string{roomID: perms},
	})
	if err != nil {
		return "", err
	}
	var out struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(b, &out); err != nil || out.Token == "" {
		return "", fmt.Errorf("liveblocks: unexpected authorize response")
	}
	return out.Token, nil
}

// CreateRoom creates a room with no default access, so only users holding
// an access token we issued can enter it. Existing rooms are left as is.
func (c *Client) CreateRoom(ctx context.Context, roomID string) error {
	_, err := c.postJSON(ctx, "/v2/rooms?idempotent=true", map[string]any{
		"id":              roomID,
		"defaultAccesses": []string{},
	})
	var apiErr *APIError
	if errors.As(err, &apiErr) && apiErr.Status == http.StatusConflict {
		return nil
	}
	return err
}

// DeleteRoom deletes a room and its stored document. Missing rooms are not
// an error.
func (c *Client) DeleteRoom(ctx context.Context, roomID string) error {
	_, status, err := c.do(ctx, http.MethodDelete, "/v2/rooms/"+url.PathEscape(roomID), "", nil)
	if status == http.StatusNotFound {
		return nil
	}
	return err
}

// GetYDocBinary returns the room's Yjs document encoded as a single update
// (V1), suitable for Y.applyUpdate. A missing room yields (nil, nil).
func (c *Client) GetYDocBinary(ctx context.Context, roomID string) ([]byte, error) {
	b, status, err := c.do(ctx, http.MethodGet, "/v2/rooms/"+url.PathEscape(roomID)+"/ydoc-binary", "", nil)
	if status == http.StatusNotFound {
		return nil, nil
	}
	return b, err
}

// SendYDocUpdate applies a binary Yjs update to the room's document.
func (c *Client) SendYDocUpdate(ctx context.Context, roomID string, update []byte) error {
	_, _, err := c.do(ctx, http.MethodPut, "/v2/rooms/"+url.PathEscape(roomID)+"/ydoc", "application/octet-stream", bytes.NewReader(update))
	return err
}

// Rooms adapts the client to the boards.Rooms interface (board ids).
type Rooms struct{ C *Client }

func (r Rooms) CreateRoom(ctx context.Context, boardID string) error {
	if !r.C.Configured() {
		return nil
	}
	return r.C.CreateRoom(ctx, RoomID(boardID))
}

func (r Rooms) DeleteRoom(ctx context.Context, boardID string) error {
	if !r.C.Configured() {
		return nil
	}
	return r.C.DeleteRoom(ctx, RoomID(boardID))
}
