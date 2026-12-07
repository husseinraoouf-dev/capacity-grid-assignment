package httpapi

import (
	"net/http"
	"testing"
)

func TestUpdatePersonChangesCapacityEverywhere(t *testing.T) {
	h := newTestServer(t)

	rec := do(t, h, http.MethodPatch, "/api/people/1", `{"weeklyHours": 32}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	p := decode[wirePerson](t, rec)
	if p.ID != 1 || p.Name != "Ana Ferreira" || p.WeeklyHours != 32 {
		t.Fatalf("response = %+v", p)
	}

	// The capacity view must reflect the edit: Ana's 40h week is now over.
	rec = do(t, h, http.MethodGet, "/api/capacity?from=2025-12-29&to=2026-01-16&q=Ana+Ferreira", "")
	got := decode[wireCapacity](t, rec)
	ana := got.People[0]
	if ana.WeeklyHours != 32 {
		t.Errorf("weeklyHours = %v, want 32", ana.WeeklyHours)
	}
	want := []wireCell{{40, 32, true}, {0, 32, false}, {30, 32, false}}
	for i, w := range want {
		if ana.Weeks[i] != w {
			t.Errorf("week %s = %+v, want %+v", got.Weeks[i], ana.Weeks[i], w)
		}
	}
}

func TestUpdatePersonAcceptsFractionsAndZero(t *testing.T) {
	h := newTestServer(t)

	for _, body := range []string{`{"weeklyHours": 0}`, `{"weeklyHours": 37.5}`, `{"weeklyHours": 168}`} {
		rec := do(t, h, http.MethodPatch, "/api/people/3", body)
		if rec.Code != http.StatusOK {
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
		{"no such person", "/api/people/999999", `{"weeklyHours": 40}`, http.StatusNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := do(t, h, http.MethodPatch, tt.path, tt.body)
			if rec.Code != tt.status {
				t.Fatalf("status %d, want %d: %s", rec.Code, tt.status, rec.Body)
			}
			if e := decode[wireError](t, rec); e.Error == "" {
				t.Fatal("error body has no message")
			}
		})
	}

	// None of the rejected writes may have changed anything.
	rec := do(t, h, http.MethodGet, "/api/capacity?from=2026-01-05&to=2026-01-11&q=Ana+Ferreira", "")
	if got := decode[wireCapacity](t, rec).People[0].WeeklyHours; got != 40 {
		t.Fatalf("weeklyHours = %v after rejected writes, want 40", got)
	}
}
