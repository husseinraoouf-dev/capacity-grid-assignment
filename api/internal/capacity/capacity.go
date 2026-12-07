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
// The grid cells, the over-capacity filter and the summary all use it.
func NewCell(allocated, weeklyHours float64) Cell {
	return Cell{
		Allocated:     allocated,
		Capacity:      weeklyHours,
		OverAllocated: allocated > weeklyHours,
	}
}

// PersonCells is one person's Cells for each week of a WeekRange, in order.
type PersonCells struct {
	ID    int    `json:"id"`
	Weeks []Cell `json:"weeks"`
}

// Allocation is allocated hours keyed by person id, then by week (Monday).
// Weeks with nothing allocated are absent.
type Allocation map[int]map[time.Time]float64

// ProjectHours is the hours one project takes from a person in a period.
type ProjectHours struct {
	ID    int     `json:"id"`
	Name  string  `json:"name"`
	Hours float64 `json:"hours"`
}

// Store is the data the rules need. internal/store implements it on Postgres;
// service_test.go has an in-memory one.
type Store interface {
	CountPeople(ctx context.Context, search string) (int, error)
	// PeoplePage and MatchingPeople return people in name order.
	PeoplePage(ctx context.Context, search string, limit, offset int) ([]Person, error)
	MatchingPeople(ctx context.Context, search string) ([]Person, error)
	PeopleByID(ctx context.Context, ids []int) ([]Person, error)
	WeeklyAllocation(ctx context.Context, personIDs []int, r WeekRange) (Allocation, error)
	UpdateWeeklyHours(ctx context.Context, id int, hours float64) (Person, error)
	// ProjectHours returns ErrNotFound if the person does not exist.
	ProjectHours(ctx context.Context, personID int, week WeekRange) ([]ProjectHours, error)
}

type Service struct {
	store Store
}

func NewService(s Store) *Service {
	return &Service{store: s}
}

// PeopleQuery selects a page of people. With OverIn set, only people over
// capacity in at least one week of that range match.
type PeopleQuery struct {
	Search        string
	OverIn        *WeekRange
	Limit, Offset int
}

// Page is one page of people, and how many match in total.
type Page struct {
	Total  int      `json:"total"`
	People []Person `json:"people"`
}

func (s *Service) People(ctx context.Context, q PeopleQuery) (Page, error) {
	if q.OverIn == nil {
		total, err := s.store.CountPeople(ctx, q.Search)
		if err != nil {
			return Page{}, err
		}
		people, err := s.store.PeoplePage(ctx, q.Search, q.Limit, q.Offset)
		if err != nil {
			return Page{}, err
		}
		return Page{Total: total, People: nonNil(people)}, nil
	}

	// Being over depends on the rule, so filter here rather than in SQL. This
	// loads allocation for everyone matching the search; at the production
	// roster size a precomputed weekly table would replace it.
	matching, err := s.store.MatchingPeople(ctx, q.Search)
	if err != nil {
		return Page{}, err
	}
	alloc, err := s.store.WeeklyAllocation(ctx, ids(matching), *q.OverIn)
	if err != nil {
		return Page{}, err
	}
	var over []Person
	for _, p := range matching {
		if isOver(p, alloc[p.ID]) {
			over = append(over, p)
		}
	}
	start, end := min(q.Offset, len(over)), min(q.Offset+q.Limit, len(over))
	return Page{Total: len(over), People: nonNil(over[start:end])}, nil
}

// Cells returns each requested person's cells across r, zeros included, in
// the order asked for. Unknown and repeated ids are skipped.
func (s *Service) Cells(ctx context.Context, personIDs []int, r WeekRange) ([]PersonCells, error) {
	people, err := s.store.PeopleByID(ctx, personIDs)
	if err != nil {
		return nil, err
	}
	byID := make(map[int]Person, len(people))
	for _, p := range people {
		byID[p.ID] = p
	}
	alloc, err := s.store.WeeklyAllocation(ctx, ids(people), r)
	if err != nil {
		return nil, err
	}

	out := make([]PersonCells, 0, len(people))
	seen := map[int]bool{}
	for _, id := range personIDs {
		p, ok := byID[id]
		if !ok || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, PersonCells{ID: id, Weeks: cells(p, alloc[id], r)})
	}
	return out, nil
}

// Summary describes everyone matching a search over a range.
type Summary struct {
	People         int     `json:"people"`
	OverPeople     int     `json:"overPeople"` // over in at least one week
	AllocatedHours float64 `json:"allocatedHours"`
	CapacityHours  float64 `json:"capacityHours"`
}

func (s *Service) Summary(ctx context.Context, search string, r WeekRange) (Summary, error) {
	people, err := s.store.MatchingPeople(ctx, search)
	if err != nil {
		return Summary{}, err
	}
	alloc, err := s.store.WeeklyAllocation(ctx, ids(people), r)
	if err != nil {
		return Summary{}, err
	}

	sum := Summary{People: len(people)}
	for _, p := range people {
		over := false
		for _, c := range cells(p, alloc[p.ID], r) {
			sum.AllocatedHours += c.Allocated
			sum.CapacityHours += c.Capacity
			over = over || c.OverAllocated
		}
		if over {
			sum.OverPeople++
		}
	}
	return sum, nil
}

// UpdateWeeklyHours validates and stores a person's weekly hours. With r set
// it also returns the person's cells across r under the new hours, so a
// client can show the effect without a second request.
func (s *Service) UpdateWeeklyHours(ctx context.Context, id int, hours float64, r *WeekRange) (Person, []Cell, error) {
	if hours < 0 || hours > MaxWeeklyHours {
		return Person{}, nil, Invalid(fmt.Sprintf("weeklyHours must be between 0 and %d", MaxWeeklyHours))
	}
	p, err := s.store.UpdateWeeklyHours(ctx, id, hours)
	if err != nil || r == nil {
		return p, nil, err
	}
	alloc, err := s.store.WeeklyAllocation(ctx, []int{id}, *r)
	if err != nil {
		return p, nil, err
	}
	return p, cells(p, alloc[id], *r), nil
}

// Breakdown is where one person's hours in one week come from.
type Breakdown struct {
	Week           time.Time
	AllocatedHours float64
	Projects       []ProjectHours // largest first
}

func (s *Service) Projects(ctx context.Context, personID int, week WeekRange) (Breakdown, error) {
	projects, err := s.store.ProjectHours(ctx, personID, week)
	if err != nil {
		return Breakdown{}, err
	}
	b := Breakdown{Week: week.From, Projects: nonNil(projects)}
	for _, p := range projects {
		b.AllocatedHours += p.Hours
	}
	return b, nil
}

// Headcount is how many people exist; the health check uses it.
func (s *Service) Headcount(ctx context.Context) (int, error) {
	return s.store.CountPeople(ctx, "")
}

func cells(p Person, byWeek map[time.Time]float64, r WeekRange) []Cell {
	cs := make([]Cell, len(r.Weeks))
	for i, w := range r.Weeks {
		cs[i] = NewCell(byWeek[w], p.WeeklyHours)
	}
	return cs
}

// isOver reports whether any booked week is over. Unbooked weeks can't be:
// zero allocated never exceeds capacity.
func isOver(p Person, byWeek map[time.Time]float64) bool {
	for _, hours := range byWeek {
		if NewCell(hours, p.WeeklyHours).OverAllocated {
			return true
		}
	}
	return false
}

func ids(people []Person) []int {
	out := make([]int, len(people))
	for i, p := range people {
		out[i] = p.ID
	}
	return out
}

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}
