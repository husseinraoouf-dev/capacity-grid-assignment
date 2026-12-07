package capacity

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"
)

// fakeStore is an in-memory Store: the rules are tested without a database,
// and it shows what a new data source would have to provide.
type fakeStore struct {
	people []Person                      // in name order
	alloc  map[int]map[time.Time]float64 // person -> Monday -> hours
}

func (f *fakeStore) match(search string) []Person {
	var out []Person
	for _, p := range f.people {
		if strings.Contains(strings.ToLower(p.Name), strings.ToLower(search)) {
			out = append(out, p)
		}
	}
	return out
}

func (f *fakeStore) CountPeople(_ context.Context, search string) (int, error) {
	return len(f.match(search)), nil
}

func (f *fakeStore) PeoplePage(_ context.Context, search string, limit, offset int) ([]Person, error) {
	m := f.match(search)
	return m[min(offset, len(m)):min(offset+limit, len(m))], nil
}

// PeopleAfter compares bytewise; Postgres uses the column's collation. The
// fake's names are plain ASCII, where the two agree.
func (f *fakeStore) PeopleAfter(_ context.Context, search string, after Cursor, limit int) ([]Person, error) {
	var out []Person
	for _, p := range f.match(search) {
		if (p.Name > after.Name || p.Name == after.Name && p.ID > after.ID) && len(out) < limit {
			out = append(out, p)
		}
	}
	return out, nil
}

func (f *fakeStore) MatchingPeople(_ context.Context, search string) ([]Person, error) {
	return f.match(search), nil
}

func (f *fakeStore) PeopleByID(_ context.Context, ids []int) ([]Person, error) {
	var out []Person
	for _, p := range f.people {
		if slices.Contains(ids, p.ID) {
			out = append(out, p)
		}
	}
	return out, nil
}

func (f *fakeStore) WeeklyAllocation(_ context.Context, ids []int, r WeekRange) (Allocation, error) {
	out := Allocation{}
	for _, id := range ids {
		for w, h := range f.alloc[id] {
			if _, ok := r.Index(w); ok {
				if out[id] == nil {
					out[id] = map[time.Time]float64{}
				}
				out[id][w] = h
			}
		}
	}
	return out, nil
}

func (f *fakeStore) WeeklyAllocationMatching(ctx context.Context, search string, r WeekRange) (Allocation, error) {
	matching, _ := f.MatchingPeople(ctx, search)
	ids := make([]int, len(matching))
	for i, p := range matching {
		ids[i] = p.ID
	}
	return f.WeeklyAllocation(ctx, ids, r)
}

func (f *fakeStore) UpdateWeeklyHours(_ context.Context, id int, hours float64) (Person, error) {
	for i, p := range f.people {
		if p.ID == id {
			f.people[i].WeeklyHours = hours
			return f.people[i], nil
		}
	}
	return Person{}, ErrNotFound
}

func (f *fakeStore) ProjectHours(_ context.Context, id int, _ WeekRange) ([]ProjectHours, error) {
	if ps, _ := f.PeopleByID(context.Background(), []int{id}); len(ps) == 0 {
		return nil, ErrNotFound
	}
	return nil, nil
}

var (
	w1 = time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	w2 = time.Date(2026, 1, 12, 0, 0, 0, 0, time.UTC)
)

func newFake() *fakeStore {
	return &fakeStore{
		people: []Person{
			{1, "Ana", 40},  // exactly full in w1: not over
			{2, "Bo", 40},   // over in w2 only
			{3, "Cem", 20},  // never over
			{4, "Dana", 0},  // no capacity, some hours: over
			{5, "Emil", 32}, // nothing booked
		},
		alloc: map[int]map[time.Time]float64{
			1: {w1: 40},
			2: {w1: 10, w2: 41},
			3: {w2: 5},
			4: {w1: 2},
		},
	}
}

func twoWeeks(t *testing.T) WeekRange {
	t.Helper()
	r, err := ParseWeekRange("2026-01-05", "2026-01-18")
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// The browser previews a save with the same rule (previewCell in
// web/src/cells.ts); web/src/cells.test.ts checks it against these cases.
func TestNewCellOverIsStrictlyMoreThanCapacity(t *testing.T) {
	cases := []struct {
		alloc, hours float64
		over         bool
	}{{40, 40, false}, {40.5, 40, true}, {0, 0, false}, {1, 0, true}, {0, 40, false}}
	for _, c := range cases {
		if got := NewCell(c.alloc, c.hours); got.OverAllocated != c.over || got.Capacity != c.hours {
			t.Errorf("NewCell(%v, %v) = %+v, want over=%v", c.alloc, c.hours, got, c.over)
		}
	}
}

func TestSummaryCountsPeopleNotWeeks(t *testing.T) {
	svc := NewService(newFake())

	got, err := svc.Summary(context.Background(), "", twoWeeks(t))
	if err != nil {
		t.Fatal(err)
	}
	want := Summary{
		People:         5,
		OverPeople:     2,                    // Bo and Dana; Ana at exactly 40 is full, not over
		AllocatedHours: 40 + 10 + 41 + 5 + 2, // every booked hour in range
		CapacityHours:  (40 + 40 + 20 + 0 + 32) * 2,
	}
	if got != want {
		t.Fatalf("Summary = %+v, want %+v", got, want)
	}
}

func TestPeopleOverFilterPagesTheFilteredList(t *testing.T) {
	svc := NewService(newFake())
	r := twoWeeks(t)

	page, err := svc.People(context.Background(), PeopleQuery{OverIn: &r, Limit: 1, Offset: 1})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 2 || len(page.People) != 1 || page.People[0].Name != "Dana" {
		t.Fatalf("page = %+v, want second of [Bo Dana]", page)
	}
}

func TestPeopleCursorWalksTheList(t *testing.T) {
	svc := NewService(newFake())
	ctx := context.Background()

	var names []string
	var after *Cursor
	for range 10 {
		page, err := svc.People(ctx, PeopleQuery{Limit: 2, After: after})
		if err != nil {
			t.Fatal(err)
		}
		if page.Total != 5 {
			t.Fatalf("total = %d, want 5", page.Total)
		}
		for _, p := range page.People {
			names = append(names, p.Name)
		}
		if page.Next == nil {
			break
		}
		if last := page.People[len(page.People)-1]; *page.Next != (Cursor{last.Name, last.ID}) {
			t.Fatalf("next = %+v, want the page's last person %+v", *page.Next, last)
		}
		after = page.Next
	}
	if want := []string{"Ana", "Bo", "Cem", "Dana", "Emil"}; !slices.Equal(names, want) {
		t.Fatalf("walked %v, want %v", names, want)
	}

	// A page that ends exactly at the end of the list has no next cursor.
	page, err := svc.People(ctx, PeopleQuery{Limit: 5})
	if err != nil || page.Next != nil {
		t.Fatalf("full page: next = %+v, err = %v", page.Next, err)
	}
}

func TestPeopleOverFilterWithCursor(t *testing.T) {
	svc := NewService(newFake())
	ctx := context.Background()
	r := twoWeeks(t)

	first, err := svc.People(ctx, PeopleQuery{OverIn: &r, Limit: 1})
	if err != nil {
		t.Fatal(err)
	}
	if first.Total != 2 || first.People[0].Name != "Bo" || first.Next == nil {
		t.Fatalf("first page = %+v, want Bo with a next cursor", first)
	}
	second, err := svc.People(ctx, PeopleQuery{OverIn: &r, Limit: 1, After: first.Next})
	if err != nil {
		t.Fatal(err)
	}
	if second.Total != 2 || len(second.People) != 1 || second.People[0].Name != "Dana" || second.Next != nil {
		t.Fatalf("second page = %+v, want only Dana and no next cursor", second)
	}

	// A cursor at someone who isn't over (Cem) still means "after Cem".
	page, err := svc.People(ctx, PeopleQuery{OverIn: &r, Limit: 5, After: &Cursor{"Cem", 3}})
	if err != nil || len(page.People) != 1 || page.People[0].Name != "Dana" {
		t.Fatalf("after Cem = %+v, %v; want [Dana]", page, err)
	}
}

func TestPeopleRejectsCursorWithOffset(t *testing.T) {
	svc := NewService(newFake())
	_, err := svc.People(context.Background(), PeopleQuery{Limit: 2, Offset: 2, After: &Cursor{"Bo", 2}})
	if !IsInvalid(err) {
		t.Fatalf("err = %v, want a validation error", err)
	}
}

func TestCellsAlignWithTheRangeAndKeepRequestedOrder(t *testing.T) {
	svc := NewService(newFake())

	got, err := svc.Cells(context.Background(), []int{2, 5, 99}, twoWeeks(t))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].ID != 2 || got[1].ID != 5 {
		t.Fatalf("got %+v, want Bo then Emil, unknown id skipped", got)
	}
	if want := []Cell{{10, 40, false}, {41, 40, true}}; !slices.Equal(got[0].Weeks, want) {
		t.Errorf("Bo = %+v, want %+v", got[0].Weeks, want)
	}
	if want := []Cell{{0, 32, false}, {0, 32, false}}; !slices.Equal(got[1].Weeks, want) {
		t.Errorf("Emil = %+v, want zeros", got[1].Weeks)
	}
}

func TestUpdateReturnsCellsUnderTheNewCapacity(t *testing.T) {
	svc := NewService(newFake())
	r := twoWeeks(t)

	p, cells, err := svc.UpdateWeeklyHours(context.Background(), 1, 30, &r)
	if err != nil {
		t.Fatal(err)
	}
	if p.WeeklyHours != 30 || !cells[0].OverAllocated || cells[1].OverAllocated {
		t.Fatalf("person %+v cells %+v, want Ana over in w1 only", p, cells)
	}

	if _, _, err := svc.UpdateWeeklyHours(context.Background(), 1, 169, nil); !IsInvalid(err) {
		t.Errorf("169h: err = %v, want a validation error", err)
	}
}
