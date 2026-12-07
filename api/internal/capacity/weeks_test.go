package capacity

import (
	"testing"
	"time"
)

func TestParseWeekRange(t *testing.T) {
	tests := []struct {
		name     string
		from, to string
		wantFrom string // Monday the range snaps to
		wantTo   string // Sunday the range snaps to
		wantN    int    // number of weeks
	}{
		{"already aligned", "2025-12-29", "2026-01-18", "2025-12-29", "2026-01-18", 3},
		{"mid-week ends widen to whole weeks", "2025-12-31", "2026-01-14", "2025-12-29", "2026-01-18", 3},
		{"single day is one week", "2026-01-07", "2026-01-07", "2026-01-05", "2026-01-11", 1},
		{"sunday belongs to the week before", "2026-01-11", "2026-01-11", "2026-01-05", "2026-01-11", 1},
		{"monday starts its own week", "2026-01-12", "2026-01-12", "2026-01-12", "2026-01-18", 1},
		{"year boundary uses the monday, not the iso year", "2026-01-01", "2026-01-01", "2025-12-29", "2026-01-04", 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r, err := ParseWeekRange(tt.from, tt.to)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got := r.From.Format(time.DateOnly); got != tt.wantFrom {
				t.Errorf("From = %s, want %s", got, tt.wantFrom)
			}
			if got := r.To.Format(time.DateOnly); got != tt.wantTo {
				t.Errorf("To = %s, want %s", got, tt.wantTo)
			}
			if len(r.Weeks) != tt.wantN {
				t.Fatalf("got %d weeks, want %d", len(r.Weeks), tt.wantN)
			}
			for i, w := range r.Weeks {
				if w.Weekday() != time.Monday {
					t.Errorf("week %d starts on %s", i, w.Weekday())
				}
				if want := r.From.AddDate(0, 0, 7*i); !w.Equal(want) {
					t.Errorf("week %d = %s, want %s", i, w.Format(time.DateOnly), want.Format(time.DateOnly))
				}
			}
		})
	}
}

func TestParseWeekRangeRejects(t *testing.T) {
	tests := []struct {
		name     string
		from, to string
	}{
		{"missing from", "", "2026-01-18"},
		{"missing to", "2025-12-29", ""},
		{"not a date", "yesterday", "2026-01-18"},
		{"impossible date", "2026-02-30", "2026-03-01"},
		{"datetime instead of date", "2026-01-01T00:00:00Z", "2026-01-18"},
		{"from after to", "2026-01-18", "2025-12-29"},
		{"longer than the cap", "2024-01-01", "2026-12-31"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := ParseWeekRange(tt.from, tt.to); err == nil {
				t.Fatalf("ParseWeekRange(%q, %q) succeeded, want error", tt.from, tt.to)
			}
		})
	}
}

func TestParseWeekRangeAcceptsTwoYears(t *testing.T) {
	// Production keeps up to two years of history; a full two-year view must fit.
	r, err := ParseWeekRange("2025-01-01", "2026-12-31")
	if err != nil {
		t.Fatalf("two-year range rejected: %v", err)
	}
	if len(r.Weeks) > MaxWeeks {
		t.Fatalf("got %d weeks, cap is %d", len(r.Weeks), MaxWeeks)
	}
}
