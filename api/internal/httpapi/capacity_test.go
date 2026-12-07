package httpapi

import (
	"net/http"
	"net/url"
	"slices"
	"testing"
)

// The five hand-written people in the seed, over the app's default range.
// Expected numbers were worked out by hand from the assignments table:
//   - only Monday–Friday count (Ana's first assignment runs Mon–Sun at 8h/day
//     and must come out at 40, not 56),
//   - every assignment is stored as 15 fragment rows whose hours_per_day add
//     up to the real figure, so rows are summed, never de-duplicated,
//   - an assignment that crosses a week boundary is split by day (Bo).
func TestCapacityKnownPeople(t *testing.T) {
	h := newTestServer(t)

	type week struct {
		allocated, capacity float64
		over                bool
	}
	cases := []struct {
		name  string
		id    int
		weeks [3]week // 2025-12-29, 2026-01-05, 2026-01-12
	}{
		{"Ana Ferreira", 1, [3]week{{40, 40, false}, {0, 40, false}, {30, 40, false}}},
		{"Bo Lindqvist", 2, [3]week{{0, 40, false}, {32, 40, false}, {8, 40, false}}},
		{"Cem Aydin", 3, [3]week{{0, 20, false}, {4, 20, false}, {12, 20, false}}},
		{"Dee Okafor", 4, [3]week{{0, 40, false}, {45, 40, true}, {40, 40, false}}},
		{"Eli Nakamura", 5, [3]week{{0, 0, false}, {20, 0, true}, {0, 0, false}}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			q := url.Values{"from": {"2025-12-29"}, "to": {"2026-01-16"}, "q": {c.name}}
			rec := do(t, h, http.MethodGet, "/api/capacity?"+q.Encode(), "")
			if rec.Code != http.StatusOK {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
			got := decode[wireCapacity](t, rec)

			if want := []string{"2025-12-29", "2026-01-05", "2026-01-12"}; !slices.Equal(got.Weeks, want) {
				t.Fatalf("weeks = %v, want %v", got.Weeks, want)
			}
			if got.From != "2025-12-29" || got.To != "2026-01-18" {
				t.Errorf("range = %s..%s, want 2025-12-29..2026-01-18", got.From, got.To)
			}
			if len(got.People) != 1 || got.Total != 1 {
				t.Fatalf("got %d people (total %d), want exactly %s", len(got.People), got.Total, c.name)
			}
			p := got.People[0]
			if p.ID != c.id || p.Name != c.name {
				t.Fatalf("person = %d %q, want %d %q", p.ID, p.Name, c.id, c.name)
			}
			if len(p.Weeks) != len(got.Weeks) {
				t.Fatalf("person has %d cells for %d weeks", len(p.Weeks), len(got.Weeks))
			}
			for i, w := range c.weeks {
				cell := p.Weeks[i]
				if cell.Allocated != w.allocated || cell.Capacity != w.capacity || cell.OverAllocated != w.over {
					t.Errorf("week %s = %+v, want allocated=%v capacity=%v over=%v",
						got.Weeks[i], cell, w.allocated, w.capacity, w.over)
				}
			}
		})
	}
}

func TestCapacityListsPeopleWithNothingAllocated(t *testing.T) {
	h := newTestServer(t)

	// Well past the last assignment in the seed: everyone is still listed.
	rec := do(t, h, http.MethodGet, "/api/capacity?from=2030-01-07&to=2030-01-13&limit=500", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	got := decode[wireCapacity](t, rec)
	if got.Total != 500 || len(got.People) != 500 {
		t.Fatalf("total=%d people=%d, want 500/500", got.Total, len(got.People))
	}
	for _, p := range got.People {
		if len(p.Weeks) != 1 || p.Weeks[0].Allocated != 0 {
			t.Fatalf("%s: weeks = %+v, want one empty week", p.Name, p.Weeks)
		}
	}
}

func TestCapacityMidWeekRangeCoversWholeWeek(t *testing.T) {
	h := newTestServer(t)

	// Asking for a single Wednesday still reports Bo's whole week, not a slice of it.
	rec := do(t, h, http.MethodGet, "/api/capacity?from=2026-01-07&to=2026-01-07&q=Bo+Lindqvist", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	got := decode[wireCapacity](t, rec)
	if !slices.Equal(got.Weeks, []string{"2026-01-05"}) {
		t.Fatalf("weeks = %v", got.Weeks)
	}
	if a := got.People[0].Weeks[0].Allocated; a != 32 {
		t.Fatalf("allocated = %v, want 32", a)
	}
}

func TestCapacityPagination(t *testing.T) {
	h := newTestServer(t)

	page := func(offset string) wireCapacity {
		rec := do(t, h, http.MethodGet, "/api/capacity?from=2026-01-05&to=2026-01-11&limit=3&offset="+offset, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		return decode[wireCapacity](t, rec)
	}
	first, second := page("0"), page("3")

	if first.Total != 500 || first.Limit != 3 || first.Offset != 0 || len(first.People) != 3 {
		t.Fatalf("first page: total=%d limit=%d offset=%d people=%d", first.Total, first.Limit, first.Offset, len(first.People))
	}
	if second.Offset != 3 || len(second.People) != 3 {
		t.Fatalf("second page: offset=%d people=%d", second.Offset, len(second.People))
	}
	seen := map[int]bool{}
	for _, p := range append(first.People, second.People...) {
		if seen[p.ID] {
			t.Fatalf("person %d appears on both pages", p.ID)
		}
		seen[p.ID] = true
	}
}

func TestCapacitySearchTreatsWildcardsLiterally(t *testing.T) {
	h := newTestServer(t)

	rec := do(t, h, http.MethodGet, "/api/capacity?from=2026-01-05&to=2026-01-11&q=%25", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	if got := decode[wireCapacity](t, rec); got.Total != 0 {
		t.Fatalf("q=%% matched %d people, want 0", got.Total)
	}
}

func TestCapacityRejectsBadInput(t *testing.T) {
	h := newTestServer(t)

	for _, query := range []string{
		"",
		"from=2026-01-05",
		"from=nope&to=2026-01-11",
		"from=2026-01-11&to=2026-01-05",
		"from=2020-01-01&to=2026-01-01",
		"from=2026-01-05&to=2026-01-11&limit=0",
		"from=2026-01-05&to=2026-01-11&limit=100000",
		"from=2026-01-05&to=2026-01-11&limit=ten",
		"from=2026-01-05&to=2026-01-11&offset=-1",
	} {
		t.Run(query, func(t *testing.T) {
			rec := do(t, h, http.MethodGet, "/api/capacity?"+query, "")
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status %d, want 400: %s", rec.Code, rec.Body)
			}
			if e := decode[wireError](t, rec); e.Error == "" {
				t.Fatal("error body has no message")
			}
		})
	}
}
