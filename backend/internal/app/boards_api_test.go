package app

import (
	"context"
	"strings"
	"testing"
)

type boardJSON struct {
	ID          string  `json:"id"`
	Title       string  `json:"title"`
	Persistence string  `json:"persistence"`
	Role        string  `json:"role"`
	ExpiresAt   *string `json:"expiresAt"`
}

type createdJSON struct {
	Board       boardJSON `json:"board"`
	RecoveryKey string    `json:"recoveryKey"`
}

func (c *client) createBoard(title string) createdJSON {
	c.env.t.Helper()
	var out createdJSON
	c.mustStatus(201, "POST", "/api/boards", map[string]string{"title": title}).decode(c.env.t, &out)
	return out
}

func TestGuestCreatesBoardWithoutAccount(t *testing.T) {
	env := newEnv(t)
	guest := env.newClient()
	r := guest.mustStatus(201, "POST", "/api/boards", map[string]string{"title": "Sprint plan"})
	var out createdJSON
	r.decode(t, &out)
	if out.Board.Persistence != "temporary" || out.Board.ExpiresAt == nil {
		t.Fatalf("guest board should be temporary with expiry: %+v", out.Board)
	}
	if out.Board.Role != "owner" || out.RecoveryKey == "" {
		t.Fatalf("guest should own the board and get a recovery key: %+v", out)
	}
	if out.RecoveryKey == out.Board.ID || strings.Contains(out.RecoveryKey, out.Board.ID) {
		t.Fatal("recovery key must be independent of the board id")
	}
	gotCookie := false
	for _, v := range r.Header.Values("Set-Cookie") {
		if strings.HasPrefix(v, "lwb_gid=") && strings.Contains(v, "HttpOnly") {
			gotCookie = true
		}
	}
	if !gotCookie {
		t.Fatal("guest identity cookie must be set HttpOnly")
	}
	// Survives "refresh": the same browser can load it again.
	var got struct{ Board boardJSON }
	guest.mustStatus(200, "GET", "/api/boards/"+out.Board.ID, nil).decode(t, &got)
	if got.Board.Role != "owner" || got.Board.Title != "Sprint plan" {
		t.Fatalf("reload = %+v", got.Board)
	}
	// The recovery key is stored only as a hash.
	var stored []byte
	if err := env.pool.QueryRow(context.Background(), `SELECT owner_recovery_hash FROM whiteboards WHERE id=$1`, out.Board.ID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(stored), out.RecoveryKey) {
		t.Fatal("recovery key stored in plaintext")
	}
}

func TestRegisteredUserCreatesPermanentBoard(t *testing.T) {
	env := newEnv(t)
	u := env.registered("reg")
	out := u.createBoard("Roadmap")
	if out.Board.Persistence != "permanent" || out.Board.ExpiresAt != nil || out.RecoveryKey != "" {
		t.Fatalf("registered board should be permanent: %+v", out)
	}
	var list struct{ Boards []boardJSON }
	u.mustStatus(200, "GET", "/api/boards", nil).decode(t, &list)
	if len(list.Boards) != 1 || list.Boards[0].ID != out.Board.ID {
		t.Fatalf("dashboard list = %+v", list.Boards)
	}
	u.mustStatus(200, "GET", "/api/boards?q=road", nil).decode(t, &list)
	if len(list.Boards) != 1 {
		t.Fatal("search should match title")
	}
	u.mustStatus(200, "GET", "/api/boards?q=%25", nil).decode(t, &list)
	if len(list.Boards) != 0 {
		t.Fatal("LIKE wildcards in search must be escaped")
	}
}

func TestBoardListRequiresLogin(t *testing.T) {
	env := newEnv(t)
	env.newClient().mustStatus(401, "GET", "/api/boards", nil)
}

func TestGuessingBoardIDDoesNotGrantAccess(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("secret").Board
	stranger := env.newClient()
	r := stranger.mustStatus(404, "GET", "/api/boards/"+b.ID, nil)
	unknown := stranger.mustStatus(404, "GET", "/api/boards/zzzzzzzzzzzz", nil)
	if string(r.Body) != string(unknown.Body) {
		t.Fatal("existing-but-forbidden and missing boards must look identical")
	}
	stranger.mustStatus(404, "PATCH", "/api/boards/"+b.ID, map[string]string{"title": "pwned"})
	stranger.mustStatus(404, "DELETE", "/api/boards/"+b.ID, nil)
	stranger.mustStatus(404, "GET", "/api/boards/../../etc", nil)
}

func TestRenameAndDeleteByOwner(t *testing.T) {
	env := newEnv(t)
	u := env.registered("owner")
	b := u.createBoard("old").Board
	var got struct{ Board boardJSON }
	u.mustStatus(200, "PATCH", "/api/boards/"+b.ID, map[string]string{"title": "  New   title "}).decode(t, &got)
	if got.Board.Title != "New title" {
		t.Fatalf("title = %q", got.Board.Title)
	}
	u.mustStatus(400, "PATCH", "/api/boards/"+b.ID, map[string]string{"title": strings.Repeat("x", 121)})
	u.mustStatus(204, "DELETE", "/api/boards/"+b.ID, nil)
	u.mustStatus(404, "GET", "/api/boards/"+b.ID, nil)
}

func TestClaimGuestBoardIntoAccount(t *testing.T) {
	env := newEnv(t)
	browser := env.newClient()
	created := browser.createBoard("My sketch")

	// Not logged in: cannot claim.
	browser.mustStatus(401, "POST", "/api/boards/"+created.Board.ID+"/claim", nil)

	// Same browser registers: the guest cookie proves ownership.
	browser.mustStatus(201, "POST", "/api/auth/register", map[string]string{
		"email": "claimer@example.com", "password": "s3cure-password", "displayName": "Claimer",
	})
	var got struct{ Board boardJSON }
	browser.mustStatus(200, "POST", "/api/boards/"+created.Board.ID+"/claim", nil).decode(t, &got)
	if got.Board.Persistence != "permanent" || got.Board.ExpiresAt != nil || got.Board.Role != "owner" {
		t.Fatalf("claimed board = %+v", got.Board)
	}
	var list struct{ Boards []boardJSON }
	browser.mustStatus(200, "GET", "/api/boards", nil).decode(t, &list)
	if len(list.Boards) != 1 || list.Boards[0].ID != created.Board.ID {
		t.Fatal("claimed board must appear in the dashboard")
	}
	// Claiming is idempotent for the same user.
	browser.mustStatus(200, "POST", "/api/boards/"+created.Board.ID+"/claim", nil)
	// The old recovery key is invalidated.
	other := env.newClient()
	other.mustStatus(403, "POST", "/api/boards/"+created.Board.ID+"/recover", map[string]string{"recoveryKey": created.RecoveryKey})
}

func TestClaimRequiresOwnershipProof(t *testing.T) {
	env := newEnv(t)
	guest := env.newClient()
	created := guest.createBoard("mine")
	thief := env.registered("thief")
	r := thief.mustStatus(403, "POST", "/api/boards/"+created.Board.ID+"/claim", nil)
	if r.errCode(t) != "not_owner" {
		t.Fatalf("code = %s", r.errCode(t))
	}
	thief.mustStatus(403, "POST", "/api/boards/"+created.Board.ID+"/claim", map[string]string{"recoveryKey": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"})
	// With the real recovery key (e.g. from another device) the claim works.
	other := env.registered("owner-on-laptop")
	other.mustStatus(200, "POST", "/api/boards/"+created.Board.ID+"/claim", map[string]string{"recoveryKey": created.RecoveryKey})
	// The original guest browser is no longer owner (board is now an account board).
	var got struct{ Board boardJSON }
	if r := guest.do("GET", "/api/boards/"+created.Board.ID, nil); r.Status == 200 {
		r.decode(t, &got)
		if got.Board.Role == "owner" {
			t.Fatal("guest credentials must not keep ownership after claim")
		}
	}
}

func TestRecoverGuestOwnershipOnNewDevice(t *testing.T) {
	env := newEnv(t)
	laptop := env.newClient()
	created := laptop.createBoard("trip")
	phone := env.newClient()
	phone.mustStatus(404, "GET", "/api/boards/"+created.Board.ID, nil)
	var rec createdJSON
	phone.mustStatus(200, "POST", "/api/boards/"+created.Board.ID+"/recover", map[string]string{"recoveryKey": created.RecoveryKey}).decode(t, &rec)
	if rec.RecoveryKey == "" || rec.RecoveryKey == created.RecoveryKey {
		t.Fatal("recovery must rotate the key")
	}
	var got struct{ Board boardJSON }
	phone.mustStatus(200, "GET", "/api/boards/"+created.Board.ID, nil).decode(t, &got)
	if got.Board.Role != "owner" {
		t.Fatal("phone should now own the board")
	}
	// The used key no longer works.
	env.newClient().mustStatus(403, "POST", "/api/boards/"+created.Board.ID+"/recover", map[string]string{"recoveryKey": created.RecoveryKey})
}

func TestCollaboratorsAndTransfer(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("own")
	friend := env.registered("friend")
	var me struct{ User struct{ Email string } }
	friend.mustStatus(200, "GET", "/api/auth/me", nil).decode(t, &me)
	b := owner.createBoard("team").Board

	friend.mustStatus(404, "GET", "/api/boards/"+b.ID, nil)
	owner.mustStatus(201, "POST", "/api/boards/"+b.ID+"/collaborators", map[string]string{"email": me.User.Email, "permission": "read"})
	var got struct{ Board boardJSON }
	friend.mustStatus(200, "GET", "/api/boards/"+b.ID, nil).decode(t, &got)
	if got.Board.Role != "read" {
		t.Fatalf("role = %s", got.Board.Role)
	}
	// Read-only collaborators cannot manage the board.
	friend.mustStatus(403, "PATCH", "/api/boards/"+b.ID, map[string]string{"title": "x"})
	friend.mustStatus(403, "DELETE", "/api/boards/"+b.ID, nil)
	friend.mustStatus(403, "GET", "/api/boards/"+b.ID+"/members", nil)

	owner.mustStatus(200, "POST", "/api/boards/"+b.ID+"/transfer", map[string]string{"email": me.User.Email})
	friend.mustStatus(200, "GET", "/api/boards/"+b.ID, nil).decode(t, &got)
	if got.Board.Role != "owner" {
		t.Fatal("transfer should make friend the owner")
	}
	owner.mustStatus(200, "GET", "/api/boards/"+b.ID, nil).decode(t, &got)
	if got.Board.Role != "write" {
		t.Fatalf("previous owner should keep write access, got %s", got.Board.Role)
	}
	var act struct{ Activity []struct{ Action string } }
	friend.mustStatus(200, "GET", "/api/boards/"+b.ID+"/activity", nil).decode(t, &act)
	if len(act.Activity) < 3 {
		t.Fatalf("activity = %+v", act.Activity)
	}
}

func TestGuestBoardsCannotAddCollaborators(t *testing.T) {
	env := newEnv(t)
	guest := env.newClient()
	b := guest.createBoard("g").Board
	r := guest.mustStatus(403, "POST", "/api/boards/"+b.ID+"/collaborators", map[string]string{"email": "a@example.com", "permission": "write"})
	if r.errCode(t) != "account_required" {
		t.Fatalf("code = %s", r.errCode(t))
	}
}
