package liveblocks_test

import (
	"context"
	"errors"
	"testing"

	. "github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/liveblocks/lbtest"
)

func TestRoomIDRoundTrip(t *testing.T) {
	id, ok := BoardID(RoomID("abcDEF123456"))
	if !ok || id != "abcDEF123456" {
		t.Fatal("round trip failed")
	}
	if _, ok := BoardID("other-room"); ok {
		t.Fatal("foreign room id accepted")
	}
}

func TestUnconfiguredClient(t *testing.T) {
	c := New("https://api.liveblocks.io", "")
	if c.Configured() {
		t.Fatal("empty secret should be unconfigured")
	}
	if _, err := c.AuthorizeUser(context.Background(), "u", UserInfo{}, "r", PermRead); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("err = %v", err)
	}
	if err := (Rooms{C: c}).CreateRoom(context.Background(), "b"); err != nil {
		t.Fatal("room adapter should no-op without a key")
	}
}

func TestClientAgainstFake(t *testing.T) {
	f := lbtest.NewFake()
	defer f.Close()
	c := f.Client()
	ctx := context.Background()

	if err := c.CreateRoom(ctx, "lwb-x"); err != nil {
		t.Fatal(err)
	}
	if !f.HasRoom("lwb-x") {
		t.Fatal("room not created")
	}
	tok, err := c.AuthorizeUser(ctx, "g:1", UserInfo{Name: "Ann", Color: "#ff0000", Role: "read"}, "lwb-x", PermRead)
	if err != nil || tok == "" {
		t.Fatalf("authorize: %v", err)
	}
	call, _ := f.LastAuthorize()
	if got := call.Permissions["lwb-x"]; len(got) != 2 || got[0] != "room:read" || got[1] != "room:presence:write" {
		t.Fatalf("permissions = %v", call.Permissions)
	}

	f.SetDoc("lwb-x", []byte{1, 2, 3})
	doc, err := c.GetYDocBinary(ctx, "lwb-x")
	if err != nil || len(doc) != 3 {
		t.Fatalf("ydoc: %v %v", doc, err)
	}
	if doc, err := c.GetYDocBinary(ctx, "lwb-missing"); err != nil || doc != nil {
		t.Fatalf("missing room: %v %v", doc, err)
	}
	if err := c.DeleteRoom(ctx, "lwb-x"); err != nil || f.HasRoom("lwb-x") {
		t.Fatalf("delete: %v", err)
	}
	if err := c.DeleteRoom(ctx, "lwb-x"); err != nil {
		t.Fatal("deleting a missing room should not fail")
	}
}

func TestWrongSecretSurfacesAPIError(t *testing.T) {
	f := lbtest.NewFake()
	defer f.Close()
	c := New(f.Server.URL, "sk_wrong")
	_, err := c.AuthorizeUser(context.Background(), "u", UserInfo{}, "r", PermWrite)
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Status != 401 {
		t.Fatalf("err = %v", err)
	}
	if contains(err.Error(), "sk_wrong") {
		t.Fatal("secret leaked into error message")
	}
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}
