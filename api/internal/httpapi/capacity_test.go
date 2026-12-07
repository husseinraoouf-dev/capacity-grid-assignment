package httpapi

import (
	"net/http"
	"slices"
	"strings"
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

	got := getOK[wireCapacity](t, h, "/api/capacity?from=2025-12-29&to=2026-01-16&ids=1,2,3,4,5")

	if want := []string{"2025-12-29", "2026-01-05", "2026-01-12"}; !slices.Equal(got.Weeks, want) {
		t.Fatalf("weeks = %v, want %v", got.Weeks, want)
	}
	if got.From != "2025-12-29" || got.To != "2026-01-18" {
		t.Errorf("range = %s..%s, want 2025-12-29..2026-01-18", got.From, got.To)
	}

	want := map[int][]wireCell{
		1: {{40, 40, false}, {0, 40, false}, {30, 40, false}}, // Ana
		2: {{0, 40, false}, {32, 40, false}, {8, 40, false}},  // Bo
		3: {{0, 20, false}, {4, 20, false}, {12, 20, false}},  // Cem
		4: {{0, 40, false}, {45, 40, true}, {40, 40, false}},  // Dee
		5: {{0, 0, false}, {20, 0, true}, {0, 0, false}},      // Eli
	}
	if len(got.People) != len(want) {
		t.Fatalf("got %d people, want %d", len(got.People), len(want))
	}
	for _, p := range got.People {
		if !slices.Equal(p.Weeks, want[p.ID]) {
			t.Errorf("person %d: weeks = %+v, want %+v", p.ID, p.Weeks, want[p.ID])
		}
	}
}

func TestCapacityKeepsRequestedOrderAndSkipsUnknownIDs(t *testing.T) {
	h := newTestServer(t)

	got := getOK[wireCapacity](t, h, "/api/capacity?from=2026-01-05&to=2026-01-11&ids=4,999999,1")
	var ids []int
	for _, p := range got.People {
		ids = append(ids, p.ID)
	}
	if !slices.Equal(ids, []int{4, 1}) {
		t.Fatalf("ids = %v, want [4 1]", ids)
	}
}

func TestCapacityMidWeekRangeCoversWholeWeek(t *testing.T) {
	h := newTestServer(t)

	// Asking for a single Wednesday still reports Bo's whole week, not a slice of it.
	got := getOK[wireCapacity](t, h, "/api/capacity?from=2026-01-07&to=2026-01-07&ids=2")
	if !slices.Equal(got.Weeks, []string{"2026-01-05"}) {
		t.Fatalf("weeks = %v", got.Weeks)
	}
	if a := got.People[0].Weeks[0].Allocated; a != 32 {
		t.Fatalf("allocated = %v, want 32", a)
	}
}

func TestCapacityRejectsBadInput(t *testing.T) {
	h := newTestServer(t)

	tooMany := strings.Repeat("1,", 500) + "1"
	for _, query := range []string{
		"ids=1",
		"from=2026-01-05&ids=1",
		"from=nope&to=2026-01-11&ids=1",
		"from=2026-01-11&to=2026-01-05&ids=1",
		"from=2020-01-01&to=2026-01-01&ids=1",
		"from=2026-01-05&to=2026-01-11",
		"from=2026-01-05&to=2026-01-11&ids=",
		"from=2026-01-05&to=2026-01-11&ids=abc",
		"from=2026-01-05&to=2026-01-11&ids=0",
		"from=2026-01-05&to=2026-01-11&ids=1,,2",
		"from=2026-01-05&to=2026-01-11&ids=" + tooMany,
	} {
		name := query
		if len(name) > 60 {
			name = name[:60] + "…"
		}
		t.Run(name, func(t *testing.T) {
			requireError(t, do(t, h, http.MethodGet, "/api/capacity?"+query, ""), http.StatusBadRequest)
		})
	}
}

// Figures cross-checked with an independent day-by-day SQL query over the seed.
func TestCapacitySummary(t *testing.T) {
	h := newTestServer(t)

	got := getOK[wireSummary](t, h, "/api/capacity/summary?from=2025-12-29&to=2026-01-16")
	want := wireSummary{From: "2025-12-29", To: "2026-01-18", People: 500, OverPeople: 41, AllocatedHours: 11225, CapacityHours: 52104}
	if got != want {
		t.Fatalf("summary = %+v, want %+v", got, want)
	}

	got = getOK[wireSummary](t, h, "/api/capacity/summary?from=2025-12-29&to=2026-01-16&q=fatima")
	if got.People != 8 || got.OverPeople != 1 {
		t.Fatalf("q=fatima: people=%d over=%d, want 8/1", got.People, got.OverPeople)
	}

	requireError(t, do(t, h, http.MethodGet, "/api/capacity/summary?from=2026-01-05", ""), http.StatusBadRequest)
}

func TestResponsesAreCompressedWhenAccepted(t *testing.T) {
	h := newTestServer(t)

	req := newRequest(http.MethodGet, "/api/people?limit=500")
	req.Header.Set("Accept-Encoding", "gzip, br")
	rec := serve(h, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("status %d, Content-Encoding %q", rec.Code, rec.Header().Get("Content-Encoding"))
	}
	if !strings.Contains(rec.Header().Get("Vary"), "Accept-Encoding") {
		t.Errorf("Vary = %q, want Accept-Encoding", rec.Header().Get("Vary"))
	}
	body := gunzip(t, rec.Body.Bytes())
	if !strings.Contains(body, `"total":500`) {
		t.Fatalf("decompressed body doesn't look like the people list: %.80s", body)
	}

	plain := do(t, h, http.MethodGet, "/api/people?limit=1", "")
	if plain.Header().Get("Content-Encoding") != "" {
		t.Fatalf("compressed a response the client didn't ask to be compressed")
	}
}
