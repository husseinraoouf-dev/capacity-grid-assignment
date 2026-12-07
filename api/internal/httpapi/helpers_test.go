package httpapi

import (
	"bytes"
	"compress/gzip"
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
)

// newTestServer returns the API bound to a transaction on the seeded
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
	pool, err := store.Connect(ctx, dsn)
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
	return serve(h, req)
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

func newRequest(method, path string) *http.Request {
	return httptest.NewRequest(method, path, nil)
}

func serve(h http.Handler, req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func gunzip(t *testing.T, b []byte) string {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("gzip: %v", err)
	}
	out, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("gzip: %v", err)
	}
	return string(out)
}

// getOK GETs path, requires 200 and decodes the body.
func getOK[T any](t *testing.T, h http.Handler, path string) T {
	t.Helper()
	rec := do(t, h, http.MethodGet, path, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s: status %d: %s", path, rec.Code, rec.Body)
	}
	return decode[T](t, rec)
}

// requireError checks the status and that the body is {"error": "..."}.
func requireError(t *testing.T, rec *httptest.ResponseRecorder, status int) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status %d, want %d: %s", rec.Code, status, rec.Body)
	}
	if e := decode[wireError](t, rec); e.Error == "" {
		t.Fatal("error body has no message")
	}
}

// Wire types, written out independently of the production structs so the
// tests pin the JSON contract the web client depends on.

type wireCell struct {
	Allocated     float64 `json:"allocated"`
	Capacity      float64 `json:"capacity"`
	OverAllocated bool    `json:"overAllocated"`
}

type wirePerson struct {
	ID          int     `json:"id"`
	Name        string  `json:"name"`
	WeeklyHours float64 `json:"weeklyHours"`
}

// GET /api/people
type wirePeople struct {
	Total  int          `json:"total"`
	Limit  int          `json:"limit"`
	Offset int          `json:"offset"`
	People []wirePerson `json:"people"`
	// NextCursor is null on the last page.
	NextCursor *string `json:"nextCursor"`
}

// GET /api/capacity
type wireCapacity struct {
	From   string   `json:"from"`
	To     string   `json:"to"`
	Weeks  []string `json:"weeks"`
	People []struct {
		ID    int        `json:"id"`
		Weeks []wireCell `json:"weeks"`
	} `json:"people"`
}

// GET /api/capacity/summary
type wireSummary struct {
	From           string  `json:"from"`
	To             string  `json:"to"`
	People         int     `json:"people"`
	OverPeople     int     `json:"overPeople"`
	AllocatedHours float64 `json:"allocatedHours"`
	CapacityHours  float64 `json:"capacityHours"`
}

// PATCH /api/people/{id}
type wireUpdate struct {
	Person wirePerson `json:"person"`
	From   string     `json:"from"`
	To     string     `json:"to"`
	Weeks  []string   `json:"weeks"`
	Cells  []wireCell `json:"cells"`
}

// GET /api/people/{id}/projects
type wireProjects struct {
	Week           string  `json:"week"`
	AllocatedHours float64 `json:"allocatedHours"`
	Projects       []struct {
		ID    int     `json:"id"`
		Name  string  `json:"name"`
		Hours float64 `json:"hours"`
	} `json:"projects"`
}

type wireError struct {
	Error string `json:"error"`
}
