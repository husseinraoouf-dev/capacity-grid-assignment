package httpapi

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

var strongTag = regexp.MustCompile(`^"[0-9a-f]{32}"$`)

// get sends a GET with extra headers given as name, value pairs.
func get(h http.Handler, path string, headers ...string) *httptest.ResponseRecorder {
	req := newRequest(http.MethodGet, path)
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	return serve(h, req)
}

func TestGetResponsesCarryAStableETag(t *testing.T) {
	h := newTestServer(t)

	a := get(h, "/api/people?limit=5")
	b := get(h, "/api/people?limit=5")
	if a.Code != http.StatusOK || b.Code != http.StatusOK {
		t.Fatalf("status %d / %d", a.Code, b.Code)
	}
	tag := a.Header().Get("ETag")
	if !strongTag.MatchString(tag) {
		t.Fatalf("ETag = %q, want a strong quoted hex tag", tag)
	}
	if b.Header().Get("ETag") != tag {
		t.Errorf("ETag changed between identical requests: %q then %q", tag, b.Header().Get("ETag"))
	}
	if cc := a.Header().Get("Cache-Control"); cc != "private, no-cache" {
		t.Errorf("Cache-Control = %q, want private, no-cache", cc)
	}
	if cl := a.Header().Get("Content-Length"); cl != strconv.Itoa(a.Body.Len()) {
		t.Errorf("Content-Length = %q, body is %d bytes", cl, a.Body.Len())
	}

	other := get(h, "/api/people?limit=6").Header().Get("ETag")
	if other == tag {
		t.Errorf("different bodies share ETag %q", tag)
	}
}

func TestIfNoneMatchGivesNotModified(t *testing.T) {
	h := newTestServer(t)
	const path = "/api/capacity?from=2025-12-29&to=2026-01-16&ids=1,2,3"
	tag := get(h, path).Header().Get("ETag")

	for _, inm := range []string{
		tag,
		`"nope", ` + tag,
		`"nope",` + tag + `,"other"`,
		"*",
		"W/" + tag, // If-None-Match uses weak comparison
	} {
		t.Run(inm, func(t *testing.T) {
			rec := get(h, path, "If-None-Match", inm)
			if rec.Code != http.StatusNotModified {
				t.Fatalf("status %d, want 304", rec.Code)
			}
			if rec.Body.Len() != 0 {
				t.Errorf("304 has a %d byte body", rec.Body.Len())
			}
			if rec.Header().Get("ETag") != tag || rec.Header().Get("Cache-Control") != "private, no-cache" {
				t.Errorf("304 headers: ETag %q, Cache-Control %q", rec.Header().Get("ETag"), rec.Header().Get("Cache-Control"))
			}
		})
	}

	rec := get(h, path, "If-None-Match", `"0123456789abcdef0123456789abcdef"`)
	if rec.Code != http.StatusOK || rec.Header().Get("ETag") != tag {
		t.Fatalf("stale tag: status %d, ETag %q", rec.Code, rec.Header().Get("ETag"))
	}
	decode[wireCapacity](t, rec)
}

// After a write, a client revalidating with what it holds gets the new data.
func TestETagChangesWhenDataChanges(t *testing.T) {
	h := newTestServer(t)
	paths := []string{
		"/api/people?q=Ana+Ferreira",
		"/api/capacity?from=2025-12-29&to=2026-01-16&ids=1",
		"/api/capacity/summary?from=2025-12-29&to=2026-01-16",
	}
	before := map[string]string{}
	for _, p := range paths {
		before[p] = get(h, p).Header().Get("ETag")
	}

	patch := do(t, h, http.MethodPatch, "/api/people/1", `{"weeklyHours": 32}`)
	if patch.Code != http.StatusOK {
		t.Fatalf("PATCH status %d: %s", patch.Code, patch.Body)
	}
	if cc := patch.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("PATCH Cache-Control = %q, want no-store", cc)
	}
	if tag := patch.Header().Get("ETag"); tag != "" {
		t.Errorf("PATCH response has ETag %q", tag)
	}

	for _, p := range paths {
		rec := get(h, p, "If-None-Match", before[p])
		if rec.Code != http.StatusOK {
			t.Errorf("%s: status %d after the data changed, want 200", p, rec.Code)
			continue
		}
		if tag := rec.Header().Get("ETag"); tag == before[p] || !strongTag.MatchString(tag) {
			t.Errorf("%s: ETag %q after change (was %q)", p, tag, before[p])
		}
	}
	if got := decode[wirePeople](t, get(h, paths[0])); got.People[0].WeeklyHours != 32 {
		t.Errorf("weeklyHours = %v, want 32", got.People[0].WeeklyHours)
	}
}

func TestErrorsAreNeverValidated(t *testing.T) {
	h := newTestServer(t)

	rec := get(h, "/api/people?limit=0", "If-None-Match", "*")
	requireError(t, rec, http.StatusBadRequest)
	if tag := rec.Header().Get("ETag"); tag != "" {
		t.Errorf("error response has ETag %q", tag)
	}

	rec = get(h, "/api/people/999999/projects?week=2026-01-05", "If-None-Match", "*")
	requireError(t, rec, http.StatusNotFound)
	if tag := rec.Header().Get("ETag"); tag != "" {
		t.Errorf("404 has ETag %q", tag)
	}
}

// A gzipped body is a different representation of the same JSON, so it gets
// the weak form of the same tag; either form revalidates either encoding, and
// a 304 is never gzipped.
func TestConditionalGetWithGzip(t *testing.T) {
	h := newTestServer(t)
	const path = "/api/people?limit=500"

	plain := get(h, path).Header().Get("ETag")
	zipped := get(h, path, "Accept-Encoding", "gzip")
	if zipped.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("not compressed")
	}
	if got := zipped.Header().Get("ETag"); got != "W/"+plain {
		t.Fatalf("gzip ETag = %q, want W/%s", got, plain)
	}
	if cl := zipped.Header().Get("Content-Length"); cl != "" && cl != strconv.Itoa(zipped.Body.Len()) {
		t.Errorf("Content-Length %s doesn't match the %d byte gzip body", cl, zipped.Body.Len())
	}
	if !strings.Contains(gunzip(t, zipped.Body.Bytes()), `"total":500`) {
		t.Fatal("gzip body isn't the people list")
	}

	for _, inm := range []string{"W/" + plain, plain} {
		rec := get(h, path, "Accept-Encoding", "gzip", "If-None-Match", inm)
		if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
			t.Fatalf("If-None-Match %s: status %d, %d byte body", inm, rec.Code, rec.Body.Len())
		}
		if ce := rec.Header().Get("Content-Encoding"); ce != "" {
			t.Errorf("304 has Content-Encoding %q", ce)
		}
		if got := rec.Header().Get("ETag"); got != "W/"+plain {
			t.Errorf("304 ETag = %q, want W/%s", got, plain)
		}
		if !strings.Contains(rec.Header().Get("Vary"), "Accept-Encoding") {
			t.Errorf("304 Vary = %q", rec.Header().Get("Vary"))
		}
	}

	// And the plain client can revalidate with the tag the gzip client saw.
	if rec := get(h, path, "If-None-Match", "W/"+plain); rec.Code != http.StatusNotModified {
		t.Fatalf("plain revalidation with weak tag: status %d", rec.Code)
	}
}
