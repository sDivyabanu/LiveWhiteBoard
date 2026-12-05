package app

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks"
)

func (c *client) lbAuth(boardID string, extra ...string) response {
	body := map[string]string{"room": liveblocks.RoomID(boardID)}
	for i := 0; i+1 < len(extra); i += 2 {
		body[extra[i]] = extra[i+1]
	}
	return c.do("POST", "/api/liveblocks/auth", body)
}

func TestLiveblocksAuthOwnerGetsWriteAccess(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("rt").Board
	if !env.lb.HasRoom(liveblocks.RoomID(b.ID)) {
		t.Fatal("board creation should create the Liveblocks room")
	}
	r := owner.lbAuth(b.ID, "name", "Ada <script>", "color", "#123456")
	if r.Status != 200 || !strings.Contains(string(r.Body), `"token"`) {
		t.Fatalf("auth: %d %s", r.Status, r.Body)
	}
	call, _ := env.lb.LastAuthorize()
	perms := call.Permissions[liveblocks.RoomID(b.ID)]
	if len(call.Permissions) != 1 || len(perms) != 1 || perms[0] != "room:write" {
		t.Fatalf("owner permissions = %v", call.Permissions)
	}
	if !strings.HasPrefix(call.UserID, "g:") || call.UserInfo.Role != "owner" {
		t.Fatalf("user = %+v", call)
	}
	if strings.ContainsAny(call.UserInfo.Name, "<>") || call.UserInfo.Color != "#123456" {
		t.Fatalf("user info not sanitized: %+v", call.UserInfo)
	}
}

func TestLiveblocksAuthReadOnlyGetsReadPermissions(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("ro").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "read"})
	viewer := env.newClient()
	viewer.redeem(link.Token)
	if r := viewer.lbAuth(b.ID); r.Status != 200 {
		t.Fatalf("viewer auth: %d %s", r.Status, r.Body)
	}
	call, _ := env.lb.LastAuthorize()
	perms := call.Permissions[liveblocks.RoomID(b.ID)]
	if len(perms) != 2 || perms[0] != "room:read" || perms[1] != "room:presence:write" {
		t.Fatalf("read-only user must not get write permission: %v", perms)
	}
	for _, p := range perms {
		if strings.Contains(p, "write") && p != "room:presence:write" {
			t.Fatalf("unexpected write permission %q", p)
		}
	}
}

func TestLiveblocksAuthRejectsUnauthorizedRooms(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("private").Board
	before := len(env.lb.Authorized)

	stranger := env.newClient()
	if r := stranger.lbAuth(b.ID); r.Status != 404 {
		t.Fatalf("stranger: %d", r.Status)
	}
	// A stranger with a guest identity of their own still has no access.
	stranger.createBoard("their own")
	if r := stranger.lbAuth(b.ID); r.Status != 404 {
		t.Fatalf("stranger with identity: %d", r.Status)
	}
	for _, room := range []string{"other-room", "lwb-", "lwb-../x", "lwb-zzzzzzzzzzzz", "*"} {
		if r := owner.do("POST", "/api/liveblocks/auth", map[string]string{"room": room}); r.Status != 404 {
			t.Errorf("room %q: %d", room, r.Status)
		}
	}
	// Unknown fields (e.g. trying to request permissions) are rejected.
	if r := owner.do("POST", "/api/liveblocks/auth", map[string]any{"room": liveblocks.RoomID(b.ID), "permissions": []string{"room:write"}}); r.Status != 400 {
		t.Fatalf("extra fields: %d", r.Status)
	}
	if len(env.lb.Authorized) != before {
		t.Fatal("no token may be requested from Liveblocks for unauthorized rooms")
	}
}

func TestLiveblocksAuthAfterRevocation(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("rev").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "write"})
	p := env.newClient()
	p.redeem(link.Token)
	if r := p.lbAuth(b.ID); r.Status != 200 {
		t.Fatal("participant should connect before revocation")
	}
	owner.mustStatus(204, "DELETE", "/api/boards/"+b.ID+"/links/"+link.Link.ID, nil)
	if r := p.lbAuth(b.ID); r.Status != 404 {
		t.Fatalf("revoked participant reconnect: %d", r.Status)
	}
	if r := p.do("POST", "/api/boards/"+b.ID+"/presence/heartbeat", nil); r.Status != 404 {
		t.Fatalf("revoked heartbeat: %d", r.Status)
	}
}

func TestHeartbeatReportsRoleAndEnforcesSimultaneousLimit(t *testing.T) {
	env := newEnv(t)
	owner := env.registered("o")
	b := owner.createBoard("hb").Board
	link := owner.createLink(b.ID, map[string]any{"permission": "write", "maxConcurrent": 1})
	p1, p2 := env.newClient(), env.newClient()
	p1.redeem(link.Token)
	p2.redeem(link.Token)
	if r := p1.lbAuth(b.ID); r.Status != 200 {
		t.Fatal("p1 connect")
	}
	if r := p1.lbAuth(b.ID); r.Status != 200 {
		t.Fatal("p1 reconnect must reuse its lease")
	}
	r := p2.lbAuth(b.ID)
	if r.Status != 429 || r.errCode(t) != "link_busy" {
		t.Fatalf("p2 should be refused: %d %s", r.Status, r.Body)
	}
	var hb struct{ Role string }
	p1.mustStatus(200, "POST", "/api/boards/"+b.ID+"/presence/heartbeat", nil).decode(t, &hb)
	if hb.Role != "write" {
		t.Fatalf("role = %s", hb.Role)
	}
	p1.mustStatus(204, "POST", "/api/boards/"+b.ID+"/presence/leave", nil)
	if r := p2.lbAuth(b.ID); r.Status != 200 {
		t.Fatalf("p2 after p1 left: %d", r.Status)
	}
	// Downgrade is visible through the heartbeat.
	owner.mustStatus(200, "PATCH", "/api/boards/"+b.ID+"/links/"+link.Link.ID, map[string]any{"permission": "read"})
	p2.mustStatus(200, "POST", "/api/boards/"+b.ID+"/presence/heartbeat", nil).decode(t, &hb)
	if hb.Role != "read" {
		t.Fatalf("role after downgrade = %s", hb.Role)
	}
}

func TestLiveblocksAuthWithoutSecretReturns503(t *testing.T) {
	base := newEnv(t)
	a := New(testConfig(), base.pool, liveblocks.New("http://127.0.0.1:1", ""))
	a.createLimiter = base.app.createLimiter
	srv := httptest.NewServer(a.Router())
	defer srv.Close()
	env := &testEnv{t: t, srv: srv, app: a, pool: base.pool, lb: base.lb}
	c := env.newClient()
	b := c.createBoard("offline").Board // board creation still works without Liveblocks
	r := c.lbAuth(b.ID)
	if r.Status != 503 || r.errCode(t) != "collaboration_unavailable" {
		t.Fatalf("auth without secret: %d %s", r.Status, r.Body)
	}
	if r := c.do("POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "manual"}); r.Status != 503 {
		t.Fatalf("snapshot without secret: %d", r.Status)
	}
}

func TestSnapshotsCaptureListAndRecover(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("snap").Board
	room := liveblocks.RoomID(b.ID)

	// Empty document: nothing saved.
	var res struct {
		Saved bool
	}
	owner.mustStatus(200, "POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "auto"}).decode(t, &res)
	if res.Saved {
		t.Fatal("empty document should not be saved")
	}
	env.lb.SetDoc(room, []byte{1, 1, 9, 9, 9})
	owner.mustStatus(200, "POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "auto"}).decode(t, &res)
	if !res.Saved {
		t.Fatal("changed document should be saved")
	}
	owner.mustStatus(200, "POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "auto"}).decode(t, &res)
	if res.Saved {
		t.Fatal("unchanged document should not be saved again")
	}
	owner.mustStatus(200, "POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "manual", "label": "v1"}).decode(t, &res)
	if !res.Saved {
		t.Fatal("manual snapshot should always be saved")
	}

	latest := owner.mustStatus(200, "GET", "/api/boards/"+b.ID+"/snapshots/latest", nil)
	if string(latest.Body) != string([]byte{1, 1, 9, 9, 9}) || latest.Header.Get("Content-Type") != "application/octet-stream" {
		t.Fatalf("latest = %v %s", latest.Body, latest.Header.Get("Content-Type"))
	}
	var list struct {
		Snapshots []struct {
			ID    int64
			Kind  string
			Label string
		}
	}
	owner.mustStatus(200, "GET", "/api/boards/"+b.ID+"/snapshots", nil).decode(t, &list)
	if len(list.Snapshots) != 2 || list.Snapshots[0].Label != "v1" {
		t.Fatalf("list = %+v", list.Snapshots)
	}
	stranger := env.newClient()
	stranger.mustStatus(404, "GET", "/api/boards/"+b.ID+"/snapshots/latest", nil)
	stranger.mustStatus(404, "POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "manual"})
}

func TestReadOnlyCannotWriteSnapshots(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("ro-snap").Board
	env.lb.SetDoc(liveblocks.RoomID(b.ID), []byte{1, 1, 5})
	link := owner.createLink(b.ID, map[string]any{"permission": "read"})
	viewer := env.newClient()
	viewer.redeem(link.Token)
	r := viewer.mustStatus(403, "POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "manual"})
	if r.errCode(t) != "read_only" {
		t.Fatalf("code = %s", r.errCode(t))
	}
	// Reading history is allowed.
	viewer.mustStatus(200, "GET", "/api/boards/"+b.ID+"/snapshots", nil)
}

func TestSnapshotRetention(t *testing.T) {
	env := newEnv(t)
	owner := env.newClient()
	b := owner.createBoard("keep").Board
	room := liveblocks.RoomID(b.ID)
	for i := 0; i < 8; i++ {
		env.lb.SetDoc(room, []byte{1, 1, byte(i + 10)})
		owner.mustStatus(200, "POST", "/api/boards/"+b.ID+"/snapshots", map[string]string{"kind": "auto"})
	}
	var n int
	_ = env.pool.QueryRow(context.Background(), `SELECT count(*) FROM board_snapshots WHERE board_id=$1`, b.ID).Scan(&n)
	if n != testConfig().SnapshotsKept {
		t.Fatalf("kept %d snapshots, want %d", n, testConfig().SnapshotsKept)
	}
}

func TestGuestBoardExpiryAndCleanup(t *testing.T) {
	env := newEnv(t)
	guest := env.newClient()
	expired := guest.createBoard("old").Board
	fresh := guest.createBoard("new").Board
	user := env.registered("keep")
	permanent := user.createBoard("forever").Board
	link := guest.createLink(expired.ID, map[string]any{"permission": "write"})
	env.lb.SetDoc(liveblocks.RoomID(expired.ID), []byte{1, 1, 3})
	guest.mustStatus(200, "POST", "/api/boards/"+expired.ID+"/snapshots", map[string]string{"kind": "manual"})

	ctx := context.Background()
	if _, err := env.pool.Exec(ctx, `UPDATE whiteboards SET expires_at = now() - interval '1 minute' WHERE id = $1`, expired.ID); err != nil {
		t.Fatal(err)
	}
	// Expired boards are inaccessible immediately, before cleanup runs.
	guest.mustStatus(404, "GET", "/api/boards/"+expired.ID, nil)
	if r := env.newClient().redeem(link.Token); r.Status != 404 {
		t.Fatalf("expired board link: %d", r.Status)
	}
	if r := guest.lbAuth(expired.ID); r.Status != 404 {
		t.Fatalf("expired board room auth: %d", r.Status)
	}

	res, err := env.app.RunCleanup(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if res.BoardsDeleted != 1 {
		t.Fatalf("deleted %d boards", res.BoardsDeleted)
	}
	for table, col := range map[string]string{"board_snapshots": "board_id", "share_links": "board_id", "board_activity": "board_id"} {
		var n int
		_ = env.pool.QueryRow(ctx, `SELECT count(*) FROM `+table+` WHERE `+col+` = $1`, expired.ID).Scan(&n)
		if n != 0 {
			t.Errorf("%s still has %d rows for the expired board", table, n)
		}
	}
	if env.lb.HasRoom(liveblocks.RoomID(expired.ID)) {
		t.Fatal("expired board's Liveblocks room should be deleted")
	}
	guest.mustStatus(200, "GET", "/api/boards/"+fresh.ID, nil)
	user.mustStatus(200, "GET", "/api/boards/"+permanent.ID, nil)
}

func TestActivityExtendsGuestExpiry(t *testing.T) {
	env := newEnv(t)
	guest := env.newClient()
	b := guest.createBoard("busy").Board
	ctx := context.Background()
	if _, err := env.pool.Exec(ctx, `UPDATE whiteboards SET expires_at = now() + interval '1 minute' WHERE id = $1`, b.ID); err != nil {
		t.Fatal(err)
	}
	guest.lbAuth(b.ID)
	var hours float64
	_ = env.pool.QueryRow(ctx, `SELECT extract(epoch FROM expires_at - now())/3600 FROM whiteboards WHERE id=$1`, b.ID).Scan(&hours)
	if hours < 23 {
		t.Fatalf("expiry should slide to ~24h after activity, got %.2fh", hours)
	}
}
