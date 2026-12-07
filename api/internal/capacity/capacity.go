// Package capacity holds the planning rules: what a week is, what a person
// can work in it, and when they are over. It knows nothing about HTTP or SQL;
// data comes from a Store, so rules can change (or be tested) in one place.
package capacity

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// MaxWeeklyHours is every hour in a week; anything above is a typo.
const MaxWeeklyHours = 168

// ErrNotFound is returned when a person does not exist.
var ErrNotFound = errors.New("not found")

type Person struct {
	ID          int     `json:"id"`
	Name        string  `json:"name"`
	WeeklyHours float64 `json:"weeklyHours"`
}

// Cell is one person's load in one week.
type Cell struct {
	Allocated     float64 `json:"allocated"`
	Capacity      float64 `json:"capacity"`
	OverAllocated bool    `json:"overAllocated"`
}

// NewCell is the one place that decides what a person can work in a week and
// whether they are over. Capacity is the person's current weekly hours;
// per-week adjustments (holidays, effective-dated contracts) would go here.
func NewCell(allocated, weeklyHours float64) Cell {
	return Cell{
		Allocated:     allocated,
		Capacity:      weeklyHours,
		OverAllocated: allocated > weeklyHours,
	}
}

// PersonWeeks is a person with one Cell per week of a WeekRange, in order.
type PersonWeeks struct {
	Person
	Weeks []Cell `json:"weeks"`
}

// Allocation is allocated hours keyed by person id, then by week (Monday).
// Weeks with nothing allocated are absent.
type Allocation map[int]map[time.Time]float64

// Store is the data the rules need. internal/store implements it on Postgres.
type Store interface {
	CountPeople(ctx context.Context, search string) (int, error)
	PeoplePage(ctx context.Context, search string, limit, offset int) ([]Person, error)
	WeeklyAllocation(ctx context.Context, personIDs []int, r WeekRange) (Allocation, error)
	UpdateWeeklyHours(ctx context.Context, id int, hours float64) (Person, error)
}

type Service struct {
	store Store
}

func NewService(s Store) *Service {
	return &Service{store: s}
}

// Page is one page of people matching a search, and how many match in total.
type Page struct {
	Total  int      `json:"total"`
	People []Person `json:"people"`
}

func (s *Service) PeoplePage(ctx context.Context, search string, limit, offset int) (Page, error) {
	total, err := s.store.CountPeople(ctx, search)
	if err != nil {
		return Page{}, err
	}
	people, err := s.store.PeoplePage(ctx, search, limit, offset)
	if err != nil {
		return Page{}, err
	}
	if people == nil {
		people = []Person{}
	}
	return Page{Total: total, People: people}, nil
}

// Weeks returns every person's cells across r, zeros included.
func (s *Service) Weeks(ctx context.Context, people []Person, r WeekRange) ([]PersonWeeks, error) {
	out := make([]PersonWeeks, len(people))
	if len(people) == 0 {
		return out, nil
	}
	ids := make([]int, len(people))
	for i, p := range people {
		ids[i] = p.ID
	}
	alloc, err := s.store.WeeklyAllocation(ctx, ids, r)
	if err != nil {
		return nil, err
	}
	for i, p := range people {
		out[i] = PersonWeeks{Person: p, Weeks: cells(p, alloc[p.ID], r)}
	}
	return out, nil
}

func cells(p Person, byWeek map[time.Time]float64, r WeekRange) []Cell {
	cs := make([]Cell, len(r.Weeks))
	for i, w := range r.Weeks {
		cs[i] = NewCell(byWeek[w], p.WeeklyHours)
	}
	return cs
}

// UpdateWeeklyHours validates and stores a person's weekly hours.
func (s *Service) UpdateWeeklyHours(ctx context.Context, id int, hours float64) (Person, error) {
	if hours < 0 || hours > MaxWeeklyHours {
		return Person{}, Invalid(fmt.Sprintf("weeklyHours must be between 0 and %d", MaxWeeklyHours))
	}
	return s.store.UpdateWeeklyHours(ctx, id, hours)
}

// Headcount is how many people exist; the health check uses it.
func (s *Service) Headcount(ctx context.Context) (int, error) {
	return s.store.CountPeople(ctx, "")
}
