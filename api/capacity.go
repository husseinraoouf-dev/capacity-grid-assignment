package main

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"time"
)

const (
	defaultPageSize = 50
	maxPageSize     = 500
)

// capacityResponse is the body of GET /api/capacity.
//
// Weeks lists the Monday of every week in the (widened) range. Each person's
// Weeks has exactly one cell per entry, in the same order, so the grid can
// index by column without repeating dates in every cell.
type capacityResponse struct {
	From   string           `json:"from"`
	To     string           `json:"to"`
	Weeks  []string         `json:"weeks"`
	Total  int              `json:"total"`
	Limit  int              `json:"limit"`
	Offset int              `json:"offset"`
	People []personCapacity `json:"people"`
}

type personCapacity struct {
	ID          int        `json:"id"`
	Name        string     `json:"name"`
	WeeklyHours float64    `json:"weeklyHours"`
	Weeks       []weekCell `json:"weeks"`
}

type weekCell struct {
	Allocated     float64 `json:"allocated"`
	Capacity      float64 `json:"capacity"`
	OverAllocated bool    `json:"overAllocated"`
}

// newWeekCell is the one place that decides what a person can work in a week
// and whether they are over. Capacity is the person's current weekly hours;
// per-week adjustments (holidays, effective-dated contracts) would go here.
func newWeekCell(allocated, weeklyHours float64) weekCell {
	return weekCell{
		Allocated:     allocated,
		Capacity:      weeklyHours,
		OverAllocated: allocated > weeklyHours,
	}
}

type capacityQuery struct {
	weekRange
	search string
	limit  int
	offset int
}

// handleCapacity serves GET /api/capacity?from=YYYY-MM-DD&to=YYYY-MM-DD
// with optional q (case-insensitive name substring), limit and offset.
func (s *server) handleCapacity(w http.ResponseWriter, r *http.Request) {
	q, err := parseCapacityQuery(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	resp, err := s.loadCapacity(r.Context(), q)
	if err != nil {
		writeServerError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func parseCapacityQuery(r *http.Request) (capacityQuery, error) {
	v := r.URL.Query()
	rng, err := parseWeekRange(v.Get("from"), v.Get("to"))
	if err != nil {
		return capacityQuery{}, err
	}
	limit, err := intParam(v.Get("limit"), "limit", defaultPageSize, 1, maxPageSize)
	if err != nil {
		return capacityQuery{}, err
	}
	offset, err := intParam(v.Get("offset"), "offset", 0, 0, math.MaxInt32)
	if err != nil {
		return capacityQuery{}, err
	}
	return capacityQuery{weekRange: rng, search: v.Get("q"), limit: limit, offset: offset}, nil
}

func intParam(raw, name string, def, lo, hi int) (int, error) {
	if raw == "" {
		return def, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < lo || n > hi {
		return 0, fmt.Errorf("%s must be an integer between %d and %d", name, lo, hi)
	}
	return n, nil
}

func (s *server) loadCapacity(ctx context.Context, q capacityQuery) (capacityResponse, error) {
	resp := capacityResponse{
		From:   q.From.Format(time.DateOnly),
		To:     q.To.Format(time.DateOnly),
		Weeks:  make([]string, len(q.Weeks)),
		Limit:  q.limit,
		Offset: q.offset,
		People: []personCapacity{},
	}
	for i, w := range q.Weeks {
		resp.Weeks[i] = w.Format(time.DateOnly)
	}

	if err := s.db.QueryRow(ctx, countPeopleSQL, q.search).Scan(&resp.Total); err != nil {
		return resp, fmt.Errorf("count people: %w", err)
	}

	people, err := s.loadPeoplePage(ctx, q)
	if err != nil {
		return resp, err
	}
	if len(people) == 0 {
		return resp, nil
	}

	ids := make([]int, len(people))
	row := make(map[int]int, len(people)) // person id -> index in people
	for i, p := range people {
		ids[i] = p.ID
		row[p.ID] = i
	}
	allocated := make([][]float64, len(people))
	for i := range allocated {
		allocated[i] = make([]float64, len(q.Weeks))
	}

	rows, err := s.db.Query(ctx, weeklyAllocationSQL, ids, q.From, q.To)
	if err != nil {
		return resp, fmt.Errorf("weekly allocation: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			personID  int
			weekStart time.Time
			hours     float64
		)
		if err := rows.Scan(&personID, &weekStart, &hours); err != nil {
			return resp, fmt.Errorf("scan allocation: %w", err)
		}
		col := int(weekStart.Sub(q.From).Hours()/24) / 7
		allocated[row[personID]][col] = hours
	}
	if err := rows.Err(); err != nil {
		return resp, fmt.Errorf("weekly allocation: %w", err)
	}

	for i := range people {
		people[i].Weeks = make([]weekCell, len(q.Weeks))
		for col, hours := range allocated[i] {
			people[i].Weeks[col] = newWeekCell(hours, people[i].WeeklyHours)
		}
	}
	resp.People = people
	return resp, nil
}

func (s *server) loadPeoplePage(ctx context.Context, q capacityQuery) ([]personCapacity, error) {
	rows, err := s.db.Query(ctx, peoplePageSQL, q.search, q.limit, q.offset)
	if err != nil {
		return nil, fmt.Errorf("people page: %w", err)
	}
	defer rows.Close()

	var people []personCapacity
	for rows.Next() {
		var p personCapacity
		if err := rows.Scan(&p.ID, &p.Name, &p.WeeklyHours); err != nil {
			return nil, fmt.Errorf("scan person: %w", err)
		}
		people = append(people, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("people page: %w", err)
	}
	return people, nil
}

// Name search is a plain substring match (strpos, not LIKE), so characters
// such as % and _ in a search mean themselves.
const countPeopleSQL = `
SELECT count(*)
FROM people
WHERE strpos(lower(name), lower($1)) > 0`

const peoplePageSQL = `
SELECT id, name, weekly_hours::float8
FROM people
WHERE strpos(lower(name), lower($1)) > 0
ORDER BY name, id
LIMIT $2 OFFSET $3`

// weeklyAllocationSQL returns allocated hours per person per week, only for
// weeks with any allocation (the caller fills the zeros).
//
// Rows overlapping the range are first collapsed per (person, start, end):
// an assignment may be stored as several rows whose hours_per_day add up to
// the real figure, and collapsing before expanding avoids generating the same
// days many times (about 6x faster on the seed; totals are unchanged because
// it is still a plain sum). Each span is then expanded to the days it covers
// inside the range, Saturdays and Sundays are dropped, and the rest are
// summed per ISO week.
//
// Days are produced with integer date arithmetic rather than timestamps, so
// the session time zone can never shift a day across a week boundary.
const weeklyAllocationSQL = `
WITH spans AS (
    SELECT person_id,
           greatest(start_date, $2::date) AS first_day,
           least(end_date, $3::date)      AS last_day,
           sum(hours_per_day)             AS hours_per_day
    FROM assignments
    WHERE person_id = ANY($1::int[])
      AND start_date <= $3::date
      AND end_date   >= $2::date
    GROUP BY person_id, start_date, end_date
)
SELECT s.person_id,
       day.d - (extract(isodow FROM day.d)::int - 1) AS week_start,
       sum(s.hours_per_day)::float8 AS allocated
FROM spans s
CROSS JOIN LATERAL (
    SELECT s.first_day + n AS d
    FROM generate_series(0, s.last_day - s.first_day) AS n
) AS day
WHERE extract(isodow FROM day.d) < 6
GROUP BY s.person_id, week_start`
