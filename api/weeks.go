package main

import (
	"errors"
	"fmt"
	"time"
)

// maxWeeks caps a single capacity request. Two years of history is the
// production ceiling; 106 leaves room for both ends being widened to whole weeks.
const maxWeeks = 106

// weekRange is a request range widened to whole ISO weeks: From is a Monday,
// To is the Sunday that ends the last week, and Weeks holds each Monday.
// All times are UTC midnight; they represent calendar dates, not instants.
type weekRange struct {
	From  time.Time
	To    time.Time
	Weeks []time.Time
}

// parseWeekRange validates from/to (YYYY-MM-DD, inclusive) and widens them to
// whole weeks, so no column ever shows a partial week's sum.
func parseWeekRange(from, to string) (weekRange, error) {
	f, err := parseDate("from", from)
	if err != nil {
		return weekRange{}, err
	}
	t, err := parseDate("to", to)
	if err != nil {
		return weekRange{}, err
	}
	if t.Before(f) {
		return weekRange{}, errors.New("from must not be after to")
	}

	r := weekRange{From: mondayOf(f), To: mondayOf(t).AddDate(0, 0, 6)}
	for w := r.From; !w.After(r.To); w = w.AddDate(0, 0, 7) {
		r.Weeks = append(r.Weeks, w)
		if len(r.Weeks) > maxWeeks {
			return weekRange{}, fmt.Errorf("range spans more than %d weeks", maxWeeks)
		}
	}
	return r, nil
}

func parseDate(name, s string) (time.Time, error) {
	if s == "" {
		return time.Time{}, fmt.Errorf("%s is required (YYYY-MM-DD)", name)
	}
	d, err := time.Parse(time.DateOnly, s)
	if err != nil {
		return time.Time{}, fmt.Errorf("%s must be a date in YYYY-MM-DD form", name)
	}
	return d, nil
}

// mondayOf returns the Monday starting d's ISO week.
func mondayOf(d time.Time) time.Time {
	daysSinceMonday := (int(d.Weekday()) + 6) % 7
	return d.AddDate(0, 0, -daysSinceMonday)
}
