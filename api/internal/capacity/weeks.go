package capacity

import (
	"errors"
	"fmt"
	"time"
)

// MaxWeeks caps a single request. Two years of history is the production
// ceiling; 106 leaves room for both ends being widened to whole weeks.
const MaxWeeks = 106

// WeekRange is a requested range widened to whole ISO weeks: From is a
// Monday, To is the Sunday that ends the last week, and Weeks holds each
// Monday. All times are UTC midnight; they represent calendar dates.
type WeekRange struct {
	From  time.Time
	To    time.Time
	Weeks []time.Time
}

// ParseWeekRange validates from/to (YYYY-MM-DD, inclusive) and widens them
// to whole weeks, so no column ever shows a partial week's sum.
func ParseWeekRange(from, to string) (WeekRange, error) {
	f, err := parseDate("from", from)
	if err != nil {
		return WeekRange{}, err
	}
	t, err := parseDate("to", to)
	if err != nil {
		return WeekRange{}, err
	}
	if t.Before(f) {
		return WeekRange{}, Invalid("from must not be after to")
	}

	r := WeekRange{From: MondayOf(f), To: MondayOf(t).AddDate(0, 0, 6)}
	for w := r.From; !w.After(r.To); w = w.AddDate(0, 0, 7) {
		r.Weeks = append(r.Weeks, w)
		if len(r.Weeks) > MaxWeeks {
			return WeekRange{}, Invalid(fmt.Sprintf("range spans more than %d weeks", MaxWeeks))
		}
	}
	return r, nil
}

// ParseWeek is the one week containing date.
func ParseWeek(date string) (WeekRange, error) {
	return ParseWeekRange(date, date)
}

// Index is the column of the week starting on monday, if it is in the range.
func (r WeekRange) Index(monday time.Time) (int, bool) {
	days := int(monday.Sub(r.From).Hours() / 24)
	if days < 0 || days%7 != 0 || days/7 >= len(r.Weeks) {
		return 0, false
	}
	return days / 7, true
}

func parseDate(name, s string) (time.Time, error) {
	if s == "" {
		return time.Time{}, Invalid(name + " is required (YYYY-MM-DD)")
	}
	d, err := time.Parse(time.DateOnly, s)
	if err != nil {
		return time.Time{}, Invalid(name + " must be a date in YYYY-MM-DD form")
	}
	return d, nil
}

// MondayOf returns the Monday starting d's ISO week.
func MondayOf(d time.Time) time.Time {
	daysSinceMonday := (int(d.Weekday()) + 6) % 7
	return d.AddDate(0, 0, -daysSinceMonday)
}

// ValidationError is input the caller can fix; the HTTP layer maps it to 400.
type ValidationError struct{ msg string }

func (e *ValidationError) Error() string { return e.msg }

// Invalid returns a ValidationError with msg.
func Invalid(msg string) error { return &ValidationError{msg: msg} }

// IsInvalid reports whether err is (or wraps) a ValidationError.
func IsInvalid(err error) bool {
	var v *ValidationError
	return errors.As(err, &v)
}
