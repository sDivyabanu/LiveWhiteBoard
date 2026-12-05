package httpx

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestWriteErrorHidesInternalCause(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/x", nil)
	WriteError(rec, req, errors.New("pq: password=hunter2 failed"))
	if rec.Code != 500 {
		t.Fatalf("status = %d", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "hunter2") {
		t.Fatal("internal error details leaked into response")
	}
}

func TestWriteErrorAPIError(t *testing.T) {
	rec := httptest.NewRecorder()
	WriteError(rec, httptest.NewRequest("GET", "/", nil), Forbidden("read_only", "Read only."))
	var body struct {
		Error struct{ Code, Message string } `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if rec.Code != 403 || body.Error.Code != "read_only" {
		t.Fatalf("got %d %+v", rec.Code, body)
	}
}

func TestDecodeRejectsUnknownFields(t *testing.T) {
	req := httptest.NewRequest("POST", "/", strings.NewReader(`{"title":"a","owner":"x"}`))
	req.Header.Set("Content-Type", "application/json")
	var dst struct {
		Title string `json:"title"`
	}
	if err := Decode(req, &dst); err == nil {
		t.Fatal("expected unknown field error")
	}
}

func TestDecodeBodyLimit(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/", strings.NewReader(`{"title":"`+strings.Repeat("a", 200)+`"}`))
	req.Body = http.MaxBytesReader(rec, req.Body, 50)
	var dst struct {
		Title string `json:"title"`
	}
	err := Decode(req, &dst)
	var apiErr *Error
	if !errors.As(err, &apiErr) || apiErr.Status != 413 {
		t.Fatalf("want 413, got %v", err)
	}
}

func TestCSRFRequiresHeader(t *testing.T) {
	h := CSRF([]string{"https://app.example"})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(200)
	}))
	cases := []struct {
		name, method, origin string
		header               bool
		want                 int
	}{
		{"get passes", "GET", "", false, 200},
		{"post without header", "POST", "", false, 403},
		{"post with header", "POST", "https://app.example", true, 200},
		{"post from foreign origin", "POST", "https://evil.example", true, 403},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest(c.method, "/", nil)
			if c.header {
				req.Header.Set(CSRFHeader, "1")
			}
			if c.origin != "" {
				req.Header.Set("Origin", c.origin)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != c.want {
				t.Fatalf("status = %d, want %d", rec.Code, c.want)
			}
		})
	}
}

func TestCORSOnlyAllowsListedOrigins(t *testing.T) {
	h := CORS([]string{"https://app.example"})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	req := httptest.NewRequest("OPTIONS", "/", nil)
	req.Header.Set("Origin", "https://evil.example")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Header().Get("Access-Control-Allow-Origin") != "" || rec.Code != 403 {
		t.Fatal("foreign origin must not be allowed")
	}
	req = httptest.NewRequest("OPTIONS", "/", nil)
	req.Header.Set("Origin", "https://app.example")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Header().Get("Access-Control-Allow-Origin") != "https://app.example" {
		t.Fatal("listed origin should be allowed")
	}
}

func TestRateLimiter(t *testing.T) {
	rl := NewRateLimiter(60, 3)
	now := time.Unix(1000, 0)
	rl.now = func() time.Time { return now }
	for i := 0; i < 3; i++ {
		if !rl.Allow("ip") {
			t.Fatalf("request %d should pass", i)
		}
	}
	if rl.Allow("ip") {
		t.Fatal("4th request should be limited")
	}
	if !rl.Allow("other-ip") {
		t.Fatal("limits must be per key")
	}
	now = now.Add(2 * time.Second)
	if !rl.Allow("ip") {
		t.Fatal("tokens should refill")
	}
}

func TestClientIPTrustProxy(t *testing.T) {
	var got string
	h := ClientIPMiddleware(1)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = ClientIP(r.Context())
	}))
	req := httptest.NewRequest("GET", "/", nil)
	// The client forged the first entry; the trusted proxy appended the real IP.
	req.Header.Set("X-Forwarded-For", "1.2.3.4, 203.0.113.7")
	h.ServeHTTP(httptest.NewRecorder(), req)
	if got != "203.0.113.7" {
		t.Fatalf("ip = %q", got)
	}
	h = ClientIPMiddleware(0)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = ClientIP(r.Context())
	}))
	h.ServeHTTP(httptest.NewRecorder(), req)
	if got == "203.0.113.7" {
		t.Fatal("XFF must be ignored when proxy is not trusted")
	}
}
