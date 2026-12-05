package app

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/config"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/httpx"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks/lbtest"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/testutil"
)

// testEnv is a running API backed by a fresh database.
type testEnv struct {
	t    *testing.T
	srv  *httptest.Server
	app  *App
	pool *pgxpool.Pool
	lb   *lbtest.Fake
}

func testConfig() config.Config {
	return config.Config{
		Env:            "test",
		AllowedOrigins: []string{"http://app.test"},
		PublicAppURL:   "http://app.test",
		SessionTTL:     24 * time.Hour,
		GuestBoardTTL:  24 * time.Hour,
		CleanupEvery:   time.Minute,
		LeaseTTL:       90 * time.Second,
		SnapshotEvery:  0,
		SnapshotsKept:  5,
		MaxBodyBytes:   64 * 1024,
		MaxSnapshotLen: 1 << 20,
	}
}

func newEnv(t *testing.T, opts ...func(*App)) *testEnv {
	t.Helper()
	pool := testutil.NewDB(t)
	fake := lbtest.NewFake()
	t.Cleanup(fake.Close)
	a := New(testConfig(), pool, fake.Client())
	// Tests make many requests from one IP; relax the limiters.
	a.generalLimiter = httpx.NewRateLimiter(1e6, 1e6)
	a.authLimiter = httpx.NewRateLimiter(1e6, 1e6)
	a.createLimiter = httpx.NewRateLimiter(1e6, 1e6)
	a.shareLimiter = httpx.NewRateLimiter(1e6, 1e6)
	for _, o := range opts {
		o(a)
	}
	srv := httptest.NewServer(a.Router())
	t.Cleanup(srv.Close)
	return &testEnv{t: t, srv: srv, app: a, pool: pool, lb: fake}
}

// client is an independent browser: it has its own cookie jar.
type client struct {
	env  *testEnv
	http *http.Client
	csrf bool
}

func (e *testEnv) newClient() *client {
	jar, _ := cookiejar.New(nil)
	return &client{env: e, http: &http.Client{Jar: jar}, csrf: true}
}

type response struct {
	Status int
	Body   []byte
	Header http.Header
}

func (r response) decode(t *testing.T, v any) {
	t.Helper()
	if err := json.Unmarshal(r.Body, v); err != nil {
		t.Fatalf("decode %s: %v", r.Body, err)
	}
}

func (r response) errCode(t *testing.T) string {
	t.Helper()
	var body struct {
		Error struct{ Code string } `json:"error"`
	}
	_ = json.Unmarshal(r.Body, &body)
	return body.Error.Code
}

func (c *client) do(method, path string, body any, headers ...string) response {
	c.env.t.Helper()
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			c.env.t.Fatal(err)
		}
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, c.env.srv.URL+path, rdr)
	if err != nil {
		c.env.t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.csrf {
		req.Header.Set(httpx.CSRFHeader, "1")
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.env.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return response{Status: res.StatusCode, Body: b, Header: res.Header}
}

func (c *client) mustStatus(want int, method, path string, body any) response {
	c.env.t.Helper()
	r := c.do(method, path, body)
	if r.Status != want {
		c.env.t.Fatalf("%s %s: status %d, want %d: %s", method, path, r.Status, want, r.Body)
	}
	return r
}

var userSeq int

// registered returns a new client logged in as a fresh user.
func (e *testEnv) registered(name string) *client {
	e.t.Helper()
	userSeq++
	c := e.newClient()
	c.mustStatus(201, "POST", "/api/auth/register", map[string]string{
		"email":       name + "_" + time.Now().Format("150405.000000") + "@example.com",
		"password":    "s3cure-password",
		"displayName": name,
	})
	return c
}
