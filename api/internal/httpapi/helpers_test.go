package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"capacity/api/internal/capacity"
	"capacity/api/internal/store"

	"github.com/jackc/pgx/v5/pgxpool"
)

// newTestServer returns a server bound to a transaction on the seeded
// database. The transaction is rolled back when the test ends, so tests can
// write freely without leaking into each other or into the dev database.
//
// Integration tests are skipped when DATABASE_URL is not set.
func newTestServer(t *testing.T) http.Handler {
	t.Helper()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL not set; skipping database test")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(pool.Close)

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })

	return New(capacity.NewService(store.New(tx))).Routes()
}

func do(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var r io.Reader
	if body != "" {
		r = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, r)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("Content-Type = %q, want application/json (body: %s)", ct, rec.Body)
	}
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %s: %v", rec.Body, err)
	}
	return v
}

// Wire types, written out independently of the production structs so the
// tests pin the JSON contract the web client depends on.

type wireCell struct {
	Allocated     float64 `json:"allocated"`
	Capacity      float64 `json:"capacity"`
	OverAllocated bool    `json:"overAllocated"`
}

type wirePerson struct {
	ID          int        `json:"id"`
	Name        string     `json:"name"`
	WeeklyHours float64    `json:"weeklyHours"`
	Weeks       []wireCell `json:"weeks"`
}

type wireCapacity struct {
	From   string       `json:"from"`
	To     string       `json:"to"`
	Weeks  []string     `json:"weeks"`
	Total  int          `json:"total"`
	Limit  int          `json:"limit"`
	Offset int          `json:"offset"`
	People []wirePerson `json:"people"`
}

type wireError struct {
	Error string `json:"error"`
}
