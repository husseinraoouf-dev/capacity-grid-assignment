package store

import (
	"context"
	"os"
	"testing"
	"time"

	"capacity/api/internal/capacity"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL not set; skipping database test")
	}
	pool, err := Connect(context.Background(), dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// preparedSQL lists the statements prepared on the session. It uses the
// simple protocol so that asking doesn't itself prepare anything.
func preparedSQL(t *testing.T, db DBTX) map[string]bool {
	t.Helper()
	rows, err := db.Query(context.Background(), "SELECT statement FROM pg_prepared_statements", pgx.QueryExecModeSimpleProtocol)
	if err != nil {
		t.Fatalf("pg_prepared_statements: %v", err)
	}
	texts, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatalf("pg_prepared_statements: %v", err)
	}
	out := map[string]bool{}
	for _, s := range texts {
		out[s] = true
	}
	return out
}

// Every query is planned when the connection opens, and running every store
// method afterwards prepares nothing new: the store's calls land on those
// statements rather than on pgx's on-demand statement cache. A new query
// that isn't listed in statements fails the second check.
func TestConnectPreparesEveryStatement(t *testing.T) {
	ctx := context.Background()
	conn, err := testPool(t).Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer conn.Release()

	before := preparedSQL(t, conn)
	for _, sql := range statements {
		if !before[sql] {
			t.Errorf("not prepared on connect:%s", sql)
		}
	}

	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	s := New(tx)
	week, err := capacity.ParseWeekRange("2026-01-05", "2026-01-11")
	if err != nil {
		t.Fatal(err)
	}
	calls := []struct {
		name string
		run  func() error
	}{
		{"CountPeople", func() error { _, err := s.CountPeople(ctx, "a"); return err }},
		{"PeoplePage", func() error { _, err := s.PeoplePage(ctx, "a", 5, 0); return err }},
		{"PeopleAfter", func() error {
			_, err := s.PeopleAfter(ctx, "a", capacity.Cursor{Name: "B", ID: 1}, 5)
			return err
		}},
		{"MatchingPeople", func() error { _, err := s.MatchingPeople(ctx, "a"); return err }},
		{"PeopleByID", func() error { _, err := s.PeopleByID(ctx, []int{1, 2}); return err }},
		{"WeeklyAllocation", func() error { _, err := s.WeeklyAllocation(ctx, []int{1, 2}, week); return err }},
		{"WeeklyAllocationMatching", func() error { _, err := s.WeeklyAllocationMatching(ctx, "a", week); return err }},
		{"UpdateWeeklyHours", func() error { _, err := s.UpdateWeeklyHours(ctx, 1, 30); return err }},
		{"ProjectHours", func() error { _, err := s.ProjectHours(ctx, 4, week); return err }},
	}
	for _, c := range calls {
		if err := c.run(); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
	}

	if after := preparedSQL(t, tx); len(after) != len(before) {
		for sql := range after {
			if !before[sql] {
				t.Errorf("prepared on demand, add it to statements:%s", sql)
			}
		}
	}
}

func TestConnectKeepsWarmConnections(t *testing.T) {
	pool := testPool(t)
	deadline := time.Now().Add(5 * time.Second)
	for pool.Stat().TotalConns() < minConns {
		if time.Now().After(deadline) {
			t.Fatalf("pool has %d connections, want at least %d", pool.Stat().TotalConns(), minConns)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
