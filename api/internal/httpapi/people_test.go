package httpapi

import (
	"net/http"
	"slices"
	"testing"
)

func TestPeopleListPagination(t *testing.T) {
	h := newTestServer(t)

	first := getOK[wirePeople](t, h, "/api/people?limit=3")
	second := getOK[wirePeople](t, h, "/api/people?limit=3&offset=3")

	if first.Total != 500 || first.Limit != 3 || first.Offset != 0 || len(first.People) != 3 {
		t.Fatalf("first page: total=%d limit=%d offset=%d people=%d", first.Total, first.Limit, first.Offset, len(first.People))
	}
	if first.People[0] != (wirePerson{1, "Ana Ferreira", 40}) {
		t.Errorf("first person = %+v, want Ana Ferreira (sorted by name)", first.People[0])
	}
	seen := map[int]bool{}
	for _, p := range append(first.People, second.People...) {
		if seen[p.ID] {
			t.Fatalf("person %d appears on both pages", p.ID)
		}
		seen[p.ID] = true
	}
}

func TestPeopleSearch(t *testing.T) {
	h := newTestServer(t)

	if got := getOK[wirePeople](t, h, "/api/people?q=FATIMA"); got.Total != 8 {
		t.Errorf("q=FATIMA matched %d, want 8 (case-insensitive)", got.Total)
	}
	if got := getOK[wirePeople](t, h, "/api/people?q=%25"); got.Total != 0 {
		t.Errorf("q=%% matched %d people, want 0 (wildcards are literal)", got.Total)
	}
}

// Only people over capacity in at least one week of the range, still paged
// and sorted by name. 41 matches the summary and an independent SQL check.
func TestPeopleOverCapacityFilter(t *testing.T) {
	h := newTestServer(t)

	got := getOK[wirePeople](t, h, "/api/people?over=true&from=2025-12-29&to=2026-01-16&limit=4")
	if got.Total != 41 {
		t.Fatalf("total = %d, want 41", got.Total)
	}
	var names []string
	for _, p := range got.People {
		names = append(names, p.Name)
	}
	want := []string{"Dee Okafor", "Eli Nakamura", "Fatima Al-Rashid", "Hugo Mac Giolla Bhríde"}
	if !slices.Equal(names, want) {
		t.Fatalf("names = %v, want %v", names, want)
	}

	got = getOK[wirePeople](t, h, "/api/people?over=true&from=2025-12-29&to=2026-01-16&q=fatima")
	if got.Total != 1 || got.People[0].Name != "Fatima Al-Rashid" {
		t.Fatalf("over + q=fatima = %+v", got)
	}
}

func TestPeopleListRejectsBadInput(t *testing.T) {
	h := newTestServer(t)

	for _, query := range []string{
		"limit=0",
		"limit=100000",
		"limit=ten",
		"offset=-1",
		"over=true",
		"over=true&from=2026-01-05",
		"over=maybe&from=2026-01-05&to=2026-01-11",
	} {
		t.Run(query, func(t *testing.T) {
			requireError(t, do(t, h, http.MethodGet, "/api/people?"+query, ""), http.StatusBadRequest)
		})
	}
}

func TestUpdatePersonReturnsCellsForTheVisibleRange(t *testing.T) {
	h := newTestServer(t)

	rec := do(t, h, http.MethodPatch, "/api/people/1?from=2025-12-29&to=2026-01-16", `{"weeklyHours": 32}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	got := decode[wireUpdate](t, rec)
	if got.Person != (wirePerson{1, "Ana Ferreira", 32}) {
		t.Fatalf("person = %+v", got.Person)
	}
	if !slices.Equal(got.Weeks, []string{"2025-12-29", "2026-01-05", "2026-01-12"}) {
		t.Fatalf("weeks = %v", got.Weeks)
	}
	// Ana's 40h week is now over against 32h.
	if want := []wireCell{{40, 32, true}, {0, 32, false}, {30, 32, false}}; !slices.Equal(got.Cells, want) {
		t.Fatalf("cells = %+v, want %+v", got.Cells, want)
	}

	// Everything else that depends on her hours agrees.
	grid := getOK[wireCapacity](t, h, "/api/capacity?from=2025-12-29&to=2026-01-16&ids=1")
	if !slices.Equal(grid.People[0].Weeks, got.Cells) {
		t.Errorf("GET /api/capacity = %+v, PATCH returned %+v", grid.People[0].Weeks, got.Cells)
	}
	if s := getOK[wireSummary](t, h, "/api/capacity/summary?from=2025-12-29&to=2026-01-16"); s.OverPeople != 42 {
		t.Errorf("overPeople = %d after Ana went over, want 42", s.OverPeople)
	}
}

func TestUpdatePersonWithoutRangeReturnsOnlyThePerson(t *testing.T) {
	h := newTestServer(t)

	rec := do(t, h, http.MethodPatch, "/api/people/3", `{"weeklyHours": 37.5}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	got := decode[wireUpdate](t, rec)
	if got.Person != (wirePerson{3, "Cem Aydin", 37.5}) || got.Cells != nil || got.Weeks != nil {
		t.Fatalf("response = %+v", got)
	}
}

func TestUpdatePersonAcceptsTheWholeRange(t *testing.T) {
	h := newTestServer(t)

	for _, body := range []string{`{"weeklyHours": 0}`, `{"weeklyHours": 37.5}`, `{"weeklyHours": 168}`} {
		if rec := do(t, h, http.MethodPatch, "/api/people/3", body); rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d: %s", body, rec.Code, rec.Body)
		}
	}
}

func TestUpdatePersonRejectsBadInput(t *testing.T) {
	h := newTestServer(t)

	tests := []struct {
		name, path, body string
		status           int
	}{
		{"negative", "/api/people/1", `{"weeklyHours": -1}`, http.StatusBadRequest},
		{"more hours than a week has", "/api/people/1", `{"weeklyHours": 169}`, http.StatusBadRequest},
		{"missing field", "/api/people/1", `{}`, http.StatusBadRequest},
		{"null", "/api/people/1", `{"weeklyHours": null}`, http.StatusBadRequest},
		{"string", "/api/people/1", `{"weeklyHours": "40"}`, http.StatusBadRequest},
		{"unknown field", "/api/people/1", `{"weeklyHours": 40, "name": "x"}`, http.StatusBadRequest},
		{"not json", "/api/people/1", `weeklyHours=40`, http.StatusBadRequest},
		{"trailing data", "/api/people/1", `{"weeklyHours": 40} {}`, http.StatusBadRequest},
		{"id not a number", "/api/people/abc", `{"weeklyHours": 40}`, http.StatusBadRequest},
		{"bad range", "/api/people/1?from=2026-01-11&to=2026-01-05", `{"weeklyHours": 30}`, http.StatusBadRequest},
		{"half a range", "/api/people/1?from=2026-01-05", `{"weeklyHours": 30}`, http.StatusBadRequest},
		{"no such person", "/api/people/999999", `{"weeklyHours": 40}`, http.StatusNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			requireError(t, do(t, h, http.MethodPatch, tt.path, tt.body), tt.status)
		})
	}

	// None of the rejected writes may have changed anything.
	if got := getOK[wirePeople](t, h, "/api/people?q=Ana+Ferreira"); got.People[0].WeeklyHours != 40 {
		t.Fatalf("weeklyHours = %v after rejected writes, want 40", got.People[0].WeeklyHours)
	}
}

// Where a week's hours come from, per project. Dee's week of 5 Jan is
// Atlas 6h × Mon–Fri and Corvus 5h × Wed–Fri.
func TestPersonProjectsForAWeek(t *testing.T) {
	h := newTestServer(t)

	got := getOK[wireProjects](t, h, "/api/people/4/projects?week=2026-01-07")
	if got.Week != "2026-01-05" || got.AllocatedHours != 45 || len(got.Projects) != 2 {
		t.Fatalf("got %+v", got)
	}
	if p := got.Projects[0]; p.Name != "Atlas" || p.Hours != 30 {
		t.Errorf("first project = %+v, want Atlas 30h (largest first)", p)
	}
	if p := got.Projects[1]; p.Name != "Corvus" || p.Hours != 15 {
		t.Errorf("second project = %+v, want Corvus 15h", p)
	}

	// Bo's Corvus assignment runs Fri–Mon: only Friday counts in this week.
	bo := getOK[wireProjects](t, h, "/api/people/2/projects?week=2026-01-05")
	if bo.AllocatedHours != 32 {
		t.Errorf("Bo allocated = %v, want 32 (matches his grid cell)", bo.AllocatedHours)
	}

	// Nothing booked is an empty list, not null.
	empty := getOK[wireProjects](t, h, "/api/people/1/projects?week=2026-01-05")
	if empty.Projects == nil || len(empty.Projects) != 0 || empty.AllocatedHours != 0 {
		t.Errorf("Ana's empty week = %+v", empty)
	}
}

func TestPersonProjectsRejectsBadInput(t *testing.T) {
	h := newTestServer(t)

	requireError(t, do(t, h, http.MethodGet, "/api/people/4/projects", ""), http.StatusBadRequest)
	requireError(t, do(t, h, http.MethodGet, "/api/people/4/projects?week=soon", ""), http.StatusBadRequest)
	requireError(t, do(t, h, http.MethodGet, "/api/people/x/projects?week=2026-01-05", ""), http.StatusBadRequest)
	requireError(t, do(t, h, http.MethodGet, "/api/people/999999/projects?week=2026-01-05", ""), http.StatusNotFound)
}
