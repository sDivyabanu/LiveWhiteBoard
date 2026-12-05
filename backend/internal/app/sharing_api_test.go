package app

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/auth"
)

type linkJSON struct {
	ID            string  `json:"id"`
	Permission    string  `json:"permission"`
	Status        string  `json:"status"`
	UniqueCount   int     `json:"uniqueCount"`
	ActiveCount   int     `json:"activeCount"`
	MaxUnique     *int    `json:"maxUnique"`
	MaxConcurrent *int    `json:"maxConcurrent"`
	HasPassword   bool    `json:"hasPassword"`
	ExpiresAt     *string `json:"expiresAt"`
	TokenHint     string  `json:"tokenHint"`
}

type createdLinkJSON struct {
	Link  linkJSON `json:"link"`
	Token string   `json:"token"`
	URL   string   `json:"url"`
}

func (c *client) createLink(boardID string, body map[string]any) createdLinkJSON {
	c.env.t.Helper()
	var out createdLinkJSON
	c.mustStatus(201, "POST", "/api/boards/"+boardID+"/links", body).decode(c.env.t, &out)
	return out
}

type redemptionJSON struct {
	BoardID    string `json:"boardId"`
	Permission string `json:"permission"`
	Role       string `json:"role"`
}

func (c *client) redeem(token string, password ...string) response {
	body := map[string]string{"token": token}
	if len(password) > 0 {
		body["password"] = password[0]
	}
	return c.do("POST", "/api/share/redeem", body)
}

func TestGuestSharesEditableLinkWithGuestFriend(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("together").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "write"})
	if !strings.HasPrefix(link.URL, "http://app.test/s/") || link.Token == "" {
		t.Fatalf("url = %s", link.URL)
	}
	if strings.Contains(link.URL, b.ID) {
		t.Fatal("share URL must not be derived from the board id")
	}

	friend := env.newClient()
	var red redemptionJSON
	r := friend.redeem(link.Token)
	if r.Status != 200 {
		t.Fatalf("redeem: %d %s", r.Status, r.Body)
	}
	r.decode(t, &red)
	if red.BoardID != b.ID || red.Role != "write" {
		t.Fatalf("redemption = %+v", red)
	}
	var got struct{ Board boardJSON }
	friend.mustStatus(200, "GET", "/api/boards/"+b.ID, nil).decode(t, &got)
	if got.Board.Role != "write" {
		t.Fatalf("friend role = %s", got.Board.Role)
	}
	// The share token never grants ownership.
	friend.mustStatus(403, "PATCH", "/api/boards/"+b.ID, map[string]string{"title": "mine now"})
	friend.mustStatus(403, "DELETE", "/api/boards/"+b.ID, nil)
	friend.mustStatus(403, "GET", "/api/boards/"+b.ID+"/links", nil)
	friend.mustStatus(403, "POST", "/api/boards/"+b.ID+"/links", map[string]any{"permission": "write"})
	friend.mustStatus(401, "POST", "/api/boards/"+b.ID+"/claim", nil)
	if strings.Contains(string(friend.do("GET", "/api/boards/"+b.ID, nil).Body), "recovery") {
		t.Fatal("ownership secret leaked to a collaborator")
	}
}

func TestReadOnlyLinkGrantsReadRole(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("view").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "read"})
	viewer := env.newClient()
	var red redemptionJSON
	viewer.redeem(link.Token).decode(t, &red)
	if red.Role != "read" {
		t.Fatalf("role = %s", red.Role)
	}
	viewer.mustStatus(403, "PATCH", "/api/boards/"+b.ID, map[string]string{"title": "x"})
}

func TestTokensStoredHashed(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("h").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "read"})
	var hash []byte
	if err := env.pool.QueryRow(context.Background(), `SELECT token_hash FROM share_links WHERE id=$1`, link.Link.ID).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(hash), link.Token) || len(hash) != 32 {
		t.Fatal("share token must be stored as a SHA-256 hash")
	}
	var list struct{ Links []map[string]any }
	owner.mustStatus(200, "GET", "/api/boards/"+b.ID+"/links", nil).decode(t, &list)
	if strings.Contains(string(owner.do("GET", "/api/boards/"+b.ID+"/links", nil).Body), link.Token) {
		t.Fatal("listing links must not reveal tokens")
	}
}

func TestInvalidTokensRejected(t *testing.T) {
	env := newEnv(t)
	c := env.newClient()
	for _, tok := range []string{"", "short", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"} {
		if r := c.redeem(tok); r.Status != 404 {
			t.Errorf("token %q: status %d", tok, r.Status)
		}
	}
}

func TestGuestsCannotUseAdvancedOptions(t *testing.T) {
	env := newEnv(t)
	guest := env.newClient()
	b := guest.createBoard("g").Board
	for _, body := range []map[string]any{
		{"permission": "write", "expiresIn": "1h"},
		{"permission": "write", "maxUnique": 2},
		{"permission": "write", "maxConcurrent": 2},
		{"permission": "write", "password": "secret"},
	} {
		r := guest.mustStatus(403, "POST", "/api/boards/"+b.ID+"/links", body)
		if r.errCode(t) != "account_required" {
			t.Fatalf("code = %s", r.errCode(t))
		}
	}
}

func TestRevokedLinkStopsGrantingAccess(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("r").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "write"})
	early := env.newClient()
	if r := early.redeem(link.Token); r.Status != 200 {
		t.Fatal("redeem before revoke failed")
	}
	owner.mustStatus(204, "DELETE", "/api/boards/"+b.ID+"/links/"+link.Link.ID, nil)

	late := env.newClient()
	r := late.redeem(link.Token)
	if r.Status != 410 || r.errCode(t) != "link_revoked" {
		t.Fatalf("revoked redeem: %d %s", r.Status, r.Body)
	}
	// People who joined through the revoked link lose access too.
	early.mustStatus(404, "GET", "/api/boards/"+b.ID, nil)
	var list struct{ Links []linkJSON }
	owner.mustStatus(200, "GET", "/api/boards/"+b.ID+"/links", nil).decode(t, &list)
	if list.Links[0].Status != "revoked" {
		t.Fatalf("status = %s", list.Links[0].Status)
	}
}

func TestExpiredLinkCannotBeRedeemed(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("e").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "read", "expiresIn": "1h"})
	member := env.newClient()
	if r := member.redeem(link.Token); r.Status != 200 {
		t.Fatal("redeem before expiry failed")
	}
	if _, err := env.pool.Exec(context.Background(), `UPDATE share_links SET expires_at = now() - interval '1 second' WHERE id = $1`, link.Link.ID); err != nil {
		t.Fatal(err)
	}
	r := env.newClient().redeem(link.Token)
	if r.Status != 410 || r.errCode(t) != "link_expired" {
		t.Fatalf("expired redeem: %d %s", r.Status, r.Body)
	}
	member.mustStatus(404, "GET", "/api/boards/"+b.ID, nil)
}

func TestCustomExpiryAndValidation(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("c").Board
	future := time.Now().Add(72 * time.Hour).UTC().Format(time.RFC3339)
	l := owner.createLink(b.ID, map[string]any{"permission": "read", "expiresAt": future})
	if l.Link.ExpiresAt == nil {
		t.Fatal("custom expiry not stored")
	}
	owner.mustStatus(400, "POST", "/api/boards/"+b.ID+"/links", map[string]any{"permission": "read", "expiresAt": "2000-01-01T00:00:00Z"})
	owner.mustStatus(400, "POST", "/api/boards/"+b.ID+"/links", map[string]any{"permission": "admin"})
	owner.mustStatus(400, "POST", "/api/boards/"+b.ID+"/links", map[string]any{"permission": "read", "maxUnique": 0})
	never := owner.createLink(b.ID, map[string]any{"permission": "read", "expiresIn": "never"})
	if never.Link.ExpiresAt != nil {
		t.Fatal("never should have no expiry")
	}
}

func TestPasswordProtectedLink(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("p").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "write", "password": "open-sesame"})
	if !link.Link.HasPassword {
		t.Fatal("hasPassword false")
	}
	var stored string
	_ = env.pool.QueryRow(context.Background(), `SELECT password_hash FROM share_links WHERE id=$1`, link.Link.ID).Scan(&stored)
	if stored == "open-sesame" || !strings.HasPrefix(stored, "$2") {
		t.Fatal("link password must be bcrypt-hashed")
	}

	c := env.newClient()
	var insp struct{ RequiresPassword bool }
	c.mustStatus(200, "POST", "/api/share/inspect", map[string]string{"token": link.Token}).decode(t, &insp)
	if !insp.RequiresPassword {
		t.Fatal("inspect should report password requirement")
	}
	if r := c.redeem(link.Token); r.Status != 401 || r.errCode(t) != "password_required" {
		t.Fatalf("no password: %d %s", r.Status, r.Body)
	}
	if r := c.redeem(link.Token, "wrong"); r.Status != 401 || r.errCode(t) != "wrong_password" {
		t.Fatalf("wrong password: %d %s", r.Status, r.Body)
	}
	if r := c.redeem(link.Token, "open-sesame"); r.Status != 200 {
		t.Fatalf("right password: %d %s", r.Status, r.Body)
	}
	// Returning participant does not need the password again.
	if r := c.redeem(link.Token); r.Status != 200 {
		t.Fatalf("returning participant: %d %s", r.Status, r.Body)
	}
}

func TestUniqueParticipantLimitAndReconnects(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("u").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "write", "maxUnique": 2})

	a, bb := env.newClient(), env.newClient()
	for i := 0; i < 5; i++ { // reconnecting repeatedly must not consume slots
		if r := a.redeem(link.Token); r.Status != 200 {
			t.Fatalf("a redeem %d: %d", i, r.Status)
		}
	}
	if r := bb.redeem(link.Token); r.Status != 200 {
		t.Fatal("second participant rejected")
	}
	third := env.newClient()
	r := third.redeem(link.Token)
	if r.Status != 403 || r.errCode(t) != "link_full" {
		t.Fatalf("third participant: %d %s", r.Status, r.Body)
	}
	// The owner opening their own link does not use a slot either.
	if r := owner.redeem(link.Token); r.Status != 200 {
		t.Fatal("owner redeem failed")
	}
	var list struct{ Links []linkJSON }
	owner.mustStatus(200, "GET", "/api/boards/"+b.ID+"/links", nil).decode(t, &list)
	if list.Links[0].UniqueCount != 2 || list.Links[0].Status != "full" {
		t.Fatalf("usage = %+v", list.Links[0])
	}
	// A registered user who joins on two devices counts once.
	reg := env.registered("multi")
	owner.mustStatus(200, "PATCH", "/api/boards/"+b.ID+"/links/"+link.Link.ID, map[string]any{"maxUnique": 3})
	if r := reg.redeem(link.Token); r.Status != 200 {
		t.Fatal("registered user rejected")
	}
	// Lowering the limit below current usage is refused.
	owner.mustStatus(400, "PATCH", "/api/boards/"+b.ID+"/links/"+link.Link.ID, map[string]any{"maxUnique": 1})
}

func TestConcurrentRedemptionOfLastSlots(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("race").Board
	const limit = 3
	link := owner.createLink(b.ID, map[string]any{"permission": "write", "maxUnique": limit})

	const n = 20
	clients := make([]*client, n)
	for i := range clients {
		clients[i] = env.newClient()
	}
	var wg sync.WaitGroup
	statuses := make([]int, n)
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			statuses[i] = clients[i].redeem(link.Token).Status
		}(i)
	}
	close(start)
	wg.Wait()
	ok, full := 0, 0
	for _, s := range statuses {
		switch s {
		case 200:
			ok++
		case 403:
			full++
		default:
			t.Fatalf("unexpected status %d", s)
		}
	}
	if ok != limit || full != n-limit {
		t.Fatalf("ok=%d full=%d, want %d/%d", ok, full, limit, n-limit)
	}
	var count, members int
	_ = env.pool.QueryRow(context.Background(), `SELECT unique_count FROM share_links WHERE id=$1`, link.Link.ID).Scan(&count)
	_ = env.pool.QueryRow(context.Background(), `SELECT count(*) FROM board_members WHERE link_id=$1`, link.Link.ID).Scan(&members)
	if count != limit || members != limit {
		t.Fatalf("unique_count=%d members=%d", count, members)
	}
}

// actorFor builds the auth actor of a guest client from its membership row.
func actorForGuest(t *testing.T, env *testEnv, linkID string, nth int) auth.Actor {
	t.Helper()
	var guestID string
	err := env.pool.QueryRow(context.Background(), `SELECT guest_id FROM board_members WHERE link_id=$1 ORDER BY first_joined_at OFFSET $2 LIMIT 1`, linkID, nth).Scan(&guestID)
	if err != nil {
		t.Fatal(err)
	}
	return auth.Actor{GuestID: guestID}
}

func TestSimultaneousParticipantLimit(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("sim").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "read", "maxConcurrent": 1})
	c1, c2 := env.newClient(), env.newClient()
	c1.redeem(link.Token)
	c2.redeem(link.Token)
	a1 := actorForGuest(t, env, link.Link.ID, 0)
	a2 := actorForGuest(t, env, link.Link.ID, 1)
	ctx := context.Background()

	if _, err := env.app.share.AcquireAccess(ctx, b.ID, a1); err != nil {
		t.Fatalf("first connection: %v", err)
	}
	// Reconnecting (or a second tab) renews the same lease.
	if _, err := env.app.share.AcquireAccess(ctx, b.ID, a1); err != nil {
		t.Fatalf("reconnect: %v", err)
	}
	if _, err := env.app.share.AcquireAccess(ctx, b.ID, a2); err == nil {
		t.Fatal("second simultaneous participant should be refused")
	}
	var list struct{ Links []linkJSON }
	owner.mustStatus(200, "GET", "/api/boards/"+b.ID+"/links", nil).decode(t, &list)
	if list.Links[0].ActiveCount != 1 || list.Links[0].UniqueCount != 2 {
		t.Fatalf("usage = %+v", list.Links[0])
	}
	// When the first participant leaves, the slot frees up.
	if err := env.app.share.ReleaseLeases(ctx, b.ID, a1); err != nil {
		t.Fatal(err)
	}
	if _, err := env.app.share.AcquireAccess(ctx, b.ID, a2); err != nil {
		t.Fatalf("after release: %v", err)
	}
	// Owners are never limited.
	var ownerID string
	_ = env.pool.QueryRow(ctx, `SELECT owner_user_id FROM whiteboards WHERE id=$1`, b.ID).Scan(&ownerID)
	if g, err := env.app.share.AcquireAccess(ctx, b.ID, auth.Actor{UserID: ownerID}); err != nil || g.Role != "owner" {
		t.Fatalf("owner: %v %v", g.Role, err)
	}
}

func TestPermissionChangeAppliesToExistingParticipants(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("perm").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "write"})
	p := env.newClient()
	p.redeem(link.Token)
	owner.mustStatus(200, "PATCH", "/api/boards/"+b.ID+"/links/"+link.Link.ID, map[string]any{"permission": "read"})
	var got struct{ Board boardJSON }
	p.mustStatus(200, "GET", "/api/boards/"+b.ID, nil).decode(t, &got)
	if got.Board.Role != "read" {
		t.Fatalf("role after downgrade = %s", got.Board.Role)
	}
}
