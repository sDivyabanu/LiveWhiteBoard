package app

import (
	"strings"
	"testing"
)

func TestRegisterLoginLogout(t *testing.T) {
	env := newEnv(t)
	c := env.newClient()

	r := c.mustStatus(201, "POST", "/api/auth/register", map[string]string{
		"email": "Ada@Example.com", "password": "s3cure-password", "displayName": "Ada",
	})
	if strings.Contains(string(r.Body), "password") {
		t.Fatal("register response must not mention password hash")
	}
	var cookieHeader string
	for _, v := range r.Header.Values("Set-Cookie") {
		if strings.HasPrefix(v, "lwb_session=") {
			cookieHeader = v
		}
	}
	if !strings.Contains(cookieHeader, "HttpOnly") || !strings.Contains(cookieHeader, "SameSite=Lax") {
		t.Fatalf("session cookie must be HttpOnly and SameSite: %q", cookieHeader)
	}

	var me struct {
		User *struct{ Email, DisplayName string } `json:"user"`
	}
	c.mustStatus(200, "GET", "/api/auth/me", nil).decode(t, &me)
	if me.User == nil || me.User.Email != "ada@example.com" {
		t.Fatalf("me = %+v", me.User)
	}

	c.mustStatus(204, "POST", "/api/auth/logout", nil)
	c.mustStatus(200, "GET", "/api/auth/me", nil).decode(t, &me)
	if me.User != nil {
		t.Fatal("still logged in after logout")
	}

	// Log back in with case-insensitive email.
	other := env.newClient()
	other.mustStatus(200, "POST", "/api/auth/login", map[string]string{"email": "ADA@example.com", "password": "s3cure-password"})
	other.mustStatus(200, "GET", "/api/auth/me", nil).decode(t, &me)
	if me.User == nil {
		t.Fatal("login did not create a session")
	}
}

func TestLoginRejectsWrongPasswordAndUnknownEmail(t *testing.T) {
	env := newEnv(t)
	c := env.newClient()
	c.mustStatus(201, "POST", "/api/auth/register", map[string]string{
		"email": "bob@example.com", "password": "s3cure-password", "displayName": "Bob",
	})
	anon := env.newClient()
	r1 := anon.mustStatus(401, "POST", "/api/auth/login", map[string]string{"email": "bob@example.com", "password": "wrong-password"})
	r2 := anon.mustStatus(401, "POST", "/api/auth/login", map[string]string{"email": "nobody@example.com", "password": "wrong-password"})
	if string(r1.Body) != string(r2.Body) {
		t.Fatal("wrong password and unknown email must be indistinguishable")
	}
}

func TestRegisterValidation(t *testing.T) {
	env := newEnv(t)
	c := env.newClient()
	cases := []map[string]string{
		{"email": "not-an-email", "password": "s3cure-password", "displayName": "X"},
		{"email": "x@example.com", "password": "short", "displayName": "X"},
		{"email": "x@example.com", "password": "s3cure-password", "displayName": ""},
		{"email": "x@example.com", "password": strings.Repeat("p", 80), "displayName": "X"},
	}
	for _, body := range cases {
		c.mustStatus(400, "POST", "/api/auth/register", body)
	}
	c.mustStatus(201, "POST", "/api/auth/register", map[string]string{"email": "x@example.com", "password": "s3cure-password", "displayName": "X"})
	r := env.newClient().mustStatus(409, "POST", "/api/auth/register", map[string]string{"email": "X@example.com", "password": "s3cure-password", "displayName": "X"})
	if r.errCode(t) != "email_taken" {
		t.Fatalf("code = %s", r.errCode(t))
	}
}

func TestStateChangingRequestsRequireCSRFHeader(t *testing.T) {
	env := newEnv(t)
	c := env.newClient()
	c.csrf = false
	r := c.mustStatus(403, "POST", "/api/auth/register", map[string]string{
		"email": "c@example.com", "password": "s3cure-password", "displayName": "C",
	})
	if r.errCode(t) != "csrf" {
		t.Fatalf("code = %s", r.errCode(t))
	}
}

func TestForgedSessionCookieIsIgnored(t *testing.T) {
	env := newEnv(t)
	c := env.newClient()
	r := c.do("GET", "/api/auth/me", nil, "Cookie", "lwb_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
	if r.Status != 200 || !strings.Contains(string(r.Body), `"user":null`) {
		t.Fatalf("forged cookie must not authenticate: %d %s", r.Status, r.Body)
	}
}

func TestHealth(t *testing.T) {
	env := newEnv(t)
	c := env.newClient()
	r := c.mustStatus(200, "GET", "/healthz", nil)
	if !strings.Contains(string(r.Body), `"status":"ok"`) {
		t.Fatalf("health = %s", r.Body)
	}
}
