// Package lbtest provides an in-memory fake of the Liveblocks REST API for tests.
package lbtest

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks"
)

// Fake is an in-memory stand-in for the Liveblocks REST API, used by tests
// to verify exactly which permissions the backend requests. It implements
// only the endpoints this application calls.
type Fake struct {
	Server *httptest.Server
	Secret string

	mu         sync.Mutex
	Rooms      map[string]bool
	Docs       map[string][]byte
	Authorized []AuthorizeCall
}

// AuthorizeCall records one authorize-user request.
type AuthorizeCall struct {
	UserID      string              `json:"userId"`
	UserInfo    liveblocks.UserInfo `json:"userInfo"`
	Permissions map[string][]string `json:"permissions"`
}

// NewFake starts a fake Liveblocks server.
func NewFake() *Fake {
	f := &Fake{Secret: "sk_test_fake", Rooms: map[string]bool{}, Docs: map[string][]byte{}}
	f.Server = httptest.NewServer(http.HandlerFunc(f.serve))
	return f
}

// Client returns a client pointed at the fake.
func (f *Fake) Client() *liveblocks.Client { return liveblocks.New(f.Server.URL, f.Secret) }

// Close stops the server.
func (f *Fake) Close() { f.Server.Close() }

// LastAuthorize returns the most recent authorize call.
func (f *Fake) LastAuthorize() (AuthorizeCall, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.Authorized) == 0 {
		return AuthorizeCall{}, false
	}
	return f.Authorized[len(f.Authorized)-1], true
}

// SetDoc sets a room's document bytes.
func (f *Fake) SetDoc(room string, b []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Rooms[room] = true
	f.Docs[room] = b
}

// HasRoom reports whether a room exists.
func (f *Fake) HasRoom(room string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.Rooms[room]
}

func (f *Fake) serve(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Authorization") != "Bearer "+f.Secret {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	path := r.URL.Path
	switch {
	case r.Method == http.MethodPost && path == "/v2/authorize-user":
		var call AuthorizeCall
		if err := json.NewDecoder(r.Body).Decode(&call); err != nil {
			http.Error(w, "bad", 400)
			return
		}
		f.Authorized = append(f.Authorized, call)
		payload, _ := json.Marshal(call)
		_ = json.NewEncoder(w).Encode(map[string]string{"token": "fake." + base64.RawURLEncoding.EncodeToString(payload)})
	case r.Method == http.MethodPost && path == "/v2/rooms":
		var body struct {
			ID string `json:"id"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.Rooms[body.ID] = true
		_ = json.NewEncoder(w).Encode(map[string]string{"id": body.ID})
	case strings.HasPrefix(path, "/v2/rooms/"):
		rest := strings.TrimPrefix(path, "/v2/rooms/")
		room, sub, _ := strings.Cut(rest, "/")
		switch {
		case r.Method == http.MethodDelete && sub == "":
			if !f.Rooms[room] {
				http.Error(w, "not found", 404)
				return
			}
			delete(f.Rooms, room)
			delete(f.Docs, room)
			w.WriteHeader(204)
		case r.Method == http.MethodGet && sub == "ydoc-binary":
			if !f.Rooms[room] {
				http.Error(w, "not found", 404)
				return
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write(f.Docs[room])
		case r.Method == http.MethodPut && sub == "ydoc":
			b, _ := io.ReadAll(r.Body)
			f.Rooms[room] = true
			f.Docs[room] = append(f.Docs[room], b...)
		default:
			http.NotFound(w, r)
		}
	default:
		http.NotFound(w, r)
	}
}
