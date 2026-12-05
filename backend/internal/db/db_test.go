package db_test

import (
	"context"
	"testing"

	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/db"
	"github.com/sDivyabanu/LiveWhiteBoard/backend/internal/testutil"
)

func TestMigrationsAreIdempotent(t *testing.T) {
	pool := testutil.NewDB(t)
	applied, err := db.Migrate(context.Background(), pool)
	if err != nil {
		t.Fatal(err)
	}
	if len(applied) != 0 {
		t.Fatalf("second run applied %v", applied)
	}
}

func TestSchemaConstraints(t *testing.T) {
	pool := testutil.NewDB(t)
	ctx := context.Background()

	// A permanent board must have a user owner and no expiry.
	_, err := pool.Exec(ctx, `INSERT INTO whiteboards(id, persistence) VALUES ('abcdefghij12', 'permanent')`)
	if err == nil {
		t.Fatal("permanent board without owner accepted")
	}
	// A temporary board must have an expiry.
	_, err = pool.Exec(ctx, `INSERT INTO whiteboards(id) VALUES ('abcdefghij13')`)
	if err == nil {
		t.Fatal("temporary board without expiry accepted")
	}
	// Board ids are restricted to a safe alphabet.
	_, err = pool.Exec(ctx, `INSERT INTO whiteboards(id, expires_at) VALUES ('../etc', now())`)
	if err == nil {
		t.Fatal("unsafe board id accepted")
	}
	if _, err = pool.Exec(ctx, `INSERT INTO whiteboards(id, expires_at) VALUES ('abcdefghij14', now() + interval '1 day')`); err != nil {
		t.Fatalf("valid guest board rejected: %v", err)
	}
	// unique_count can never exceed max_unique, even if application code races.
	_, err = pool.Exec(ctx, `INSERT INTO share_links(board_id, token_hash, token_hint, permission, max_unique, unique_count)
		VALUES ('abcdefghij14', '\x01', 'x', 'write', 2, 3)`)
	if err == nil {
		t.Fatal("unique_count above max_unique accepted")
	}
}
