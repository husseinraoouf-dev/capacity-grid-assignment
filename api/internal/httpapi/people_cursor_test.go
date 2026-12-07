package httpapi

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"testing"
)

// walk follows nextCursor from the first page of base until it is null, and
// returns everyone seen in order. Every page must report the same total.
func walk(t *testing.T, h http.Handler, base string, limit int) (people []wirePerson, pages int) {
	t.Helper()
	path := base + "&limit=" + strconv.Itoa(limit)
	total := -1
	for pages = 1; pages < 1000; pages++ {
		got := getOK[wirePeople](t, h, path)
		if total == -1 {
			total = got.Total
		} else if got.Total != total {
			t.Fatalf("page %d: total %d, first page said %d", pages, got.Total, total)
		}
		if len(got.People) > limit {
			t.Fatalf("page %d has %d people, limit %d", pages, len(got.People), limit)
		}
		people = append(people, got.People...)
		if got.NextCursor == nil {
			if len(people) != total {
				t.Fatalf("walked %d people, total says %d", len(people), total)
			}
			return people, pages
		}
		if len(got.People) != limit {
			t.Fatalf("page %d is short (%d) but has a next cursor", pages, len(got.People))
		}
		path = base + "&limit=" + strconv.Itoa(limit) + "&after=" + url.QueryEscape(*got.NextCursor)
	}
	t.Fatal("cursor walk did not end")
	return nil, 0
}

func names(ps []wirePerson) []string {
	out := make([]string, len(ps))
	for i, p := range ps {
		out[i] = p.Name
	}
	return out
}

// The reference order is the offset API's single 500-person page.
func TestPeopleCursorWalksEveryoneOnceInNameOrder(t *testing.T) {
	h := newTestServer(t)
	all := getOK[wirePeople](t, h, "/api/people?limit=500")
	if all.Total != 500 || len(all.People) != 500 || all.NextCursor != nil {
		t.Fatalf("reference page: total %d, %d people, next %v", all.Total, len(all.People), all.NextCursor)
	}

	walked, pages := walk(t, h, "/api/people?", 97)
	if pages != 6 {
		t.Errorf("pages = %d, want 6 (5x97 + 15)", pages)
	}
	seen := map[int]bool{}
	for _, p := range walked {
		if seen[p.ID] {
			t.Fatalf("person %d visited twice", p.ID)
		}
		seen[p.ID] = true
	}
	if !slices.Equal(walked, all.People) {
		t.Fatalf("cursor order differs from name order:\n got %v\nwant %v", names(walked)[:10], names(all.People)[:10])
	}
}

func TestPeopleCursorWithSearch(t *testing.T) {
	h := newTestServer(t)
	all := getOK[wirePeople](t, h, "/api/people?q=an&limit=500")
	if all.Total < 20 {
		t.Fatalf("q=an matched only %d; pick a broader search", all.Total)
	}
	walked, _ := walk(t, h, "/api/people?q=an", 7)
	if !slices.Equal(walked, all.People) {
		t.Fatalf("q=an walk = %v, want %v", names(walked), names(all.People))
	}
}

func TestPeopleCursorWithOverFilter(t *testing.T) {
	h := newTestServer(t)
	const base = "/api/people?over=true&from=2025-12-29&to=2026-01-16"
	all := getOK[wirePeople](t, h, base+"&limit=500")
	walked, pages := walk(t, h, base, 4)
	if len(walked) != 41 || pages != 11 {
		t.Fatalf("walked %d over people in %d pages, want 41 in 11", len(walked), pages)
	}
	if !slices.Equal(walked, all.People) {
		t.Fatalf("over walk = %v, want %v", names(walked), names(all.People))
	}
}

// Offset pages hand out a cursor too, so a client can switch over midway.
func TestPeopleOffsetPagesCarryACursor(t *testing.T) {
	h := newTestServer(t)

	page := getOK[wirePeople](t, h, "/api/people?limit=3&offset=3")
	if page.NextCursor == nil {
		t.Fatal("offset page has no nextCursor")
	}
	byCursor := getOK[wirePeople](t, h, "/api/people?limit=3&after="+url.QueryEscape(*page.NextCursor))
	byOffset := getOK[wirePeople](t, h, "/api/people?limit=3&offset=6")
	if !slices.Equal(byCursor.People, byOffset.People) {
		t.Fatalf("after cursor = %v, offset=6 = %v", names(byCursor.People), names(byOffset.People))
	}

	if last := getOK[wirePeople](t, h, "/api/people?limit=3&offset=497"); last.NextCursor != nil {
		t.Errorf("last page has nextCursor %q", *last.NextCursor)
	}

	// null, not missing: clients test for it.
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(do(t, h, http.MethodGet, "/api/people?limit=500", "").Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	if string(raw["nextCursor"]) != "null" {
		t.Errorf("nextCursor = %s, want null", raw["nextCursor"])
	}
}

func TestPeopleCursorRejectsBadInput(t *testing.T) {
	h := newTestServer(t)
	enc := func(s string) string { return url.QueryEscape(base64.RawURLEncoding.EncodeToString([]byte(s))) }
	good := url.QueryEscape(*getOK[wirePeople](t, h, "/api/people?limit=2").NextCursor)

	for name, query := range map[string]string{
		"not base64":      "after=%21%21%21",
		"not json":        "after=" + enc("hello"),
		"wrong shape":     "after=" + enc(`[1,2]`),
		"no id":           "after=" + enc(`{"name":"Ana"}`),
		"no name":         "after=" + enc(`{"id":1}`),
		"zero id":         "after=" + enc(`{"name":"Ana","id":0}`),
		"unknown field":   "after=" + enc(`{"name":"Ana","id":1,"x":1}`),
		"trailing data":   "after=" + enc(`{"name":"Ana","id":1}{}`),
		"with offset":     "offset=2&after=" + good,
		"with offset = 0": "offset=0&after=" + good,
	} {
		t.Run(name, func(t *testing.T) {
			requireError(t, do(t, h, http.MethodGet, "/api/people?"+query, ""), http.StatusBadRequest)
		})
	}
}
