// Package store implements capacity.Store on Postgres. All SQL lives here.
package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"capacity/api/internal/capacity"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// DBTX is the slice of pgx the store uses. Both *pgxpool.Pool and pgx.Tx
// satisfy it, which lets tests run inside a rolled-back transaction.
type DBTX interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type Store struct {
	db DBTX
}

var _ capacity.Store = (*Store)(nil)

func New(db DBTX) *Store {
	return &Store{db: db}
}

// Name search is a plain substring match (strpos, not LIKE), so characters
// such as % and _ in a search mean themselves.
const countPeopleSQL = `
SELECT count(*)
FROM people
WHERE strpos(lower(name), lower($1)) > 0`

func (s *Store) CountPeople(ctx context.Context, search string) (int, error) {
	var n int
	if err := s.db.QueryRow(ctx, countPeopleSQL, search).Scan(&n); err != nil {
		return 0, fmt.Errorf("count people: %w", err)
	}
	return n, nil
}

const peoplePageSQL = `
SELECT id, name, weekly_hours::float8
FROM people
WHERE strpos(lower(name), lower($1)) > 0
ORDER BY name, id
LIMIT $2 OFFSET $3`

func (s *Store) PeoplePage(ctx context.Context, search string, limit, offset int) ([]capacity.Person, error) {
	return s.people(ctx, peoplePageSQL, search, limit, offset)
}

// peopleAfterSQL is keyset paging. The row comparison uses the same
// collation as ORDER BY, so a page starts exactly after the previous page's
// last row however the table changed in between. There is no (name, id)
// index (the schema is fixed input); at 500 rows the scan is well under 1 ms.
const peopleAfterSQL = `
SELECT id, name, weekly_hours::float8
FROM people
WHERE strpos(lower(name), lower($1)) > 0
  AND (name, id) > ($2::text, $3::int)
ORDER BY name, id
LIMIT $4`

func (s *Store) PeopleAfter(ctx context.Context, search string, after capacity.Cursor, limit int) ([]capacity.Person, error) {
	return s.people(ctx, peopleAfterSQL, search, after.Name, after.ID, limit)
}

const matchingPeopleSQL = `
SELECT id, name, weekly_hours::float8
FROM people
WHERE strpos(lower(name), lower($1)) > 0
ORDER BY name, id`

func (s *Store) MatchingPeople(ctx context.Context, search string) ([]capacity.Person, error) {
	return s.people(ctx, matchingPeopleSQL, search)
}

const peopleByIDSQL = `
SELECT id, name, weekly_hours::float8
FROM people
WHERE id = ANY($1::int[])
ORDER BY name, id`

func (s *Store) PeopleByID(ctx context.Context, ids []int) ([]capacity.Person, error) {
	return s.people(ctx, peopleByIDSQL, ids)
}

func (s *Store) people(ctx context.Context, sql string, args ...any) ([]capacity.Person, error) {
	rows, err := s.db.Query(ctx, sql, args...)
	if err != nil {
		return nil, fmt.Errorf("people: %w", err)
	}
	people, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (capacity.Person, error) {
		var p capacity.Person
		err := r.Scan(&p.ID, &p.Name, &p.WeeklyHours)
		return p, err
	})
	if err != nil {
		return nil, fmt.Errorf("people: %w", err)
	}
	return people, nil
}

// weeklyAllocationSQL returns allocated hours per person per week, only for
// weeks with any allocation.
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

func (s *Store) WeeklyAllocation(ctx context.Context, personIDs []int, r capacity.WeekRange) (capacity.Allocation, error) {
	rows, err := s.db.Query(ctx, weeklyAllocationSQL, personIDs, r.From, r.To)
	if err != nil {
		return nil, fmt.Errorf("weekly allocation: %w", err)
	}
	defer rows.Close()

	alloc := capacity.Allocation{}
	for rows.Next() {
		var (
			personID int
			week     time.Time
			hours    float64
		)
		if err := rows.Scan(&personID, &week, &hours); err != nil {
			return nil, fmt.Errorf("weekly allocation: %w", err)
		}
		if alloc[personID] == nil {
			alloc[personID] = map[time.Time]float64{}
		}
		alloc[personID][week] = hours
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("weekly allocation: %w", err)
	}
	return alloc, nil
}

const updateWeeklyHoursSQL = `
UPDATE people
SET weekly_hours = $2
WHERE id = $1
RETURNING id, name, weekly_hours::float8`

func (s *Store) UpdateWeeklyHours(ctx context.Context, id int, hours float64) (capacity.Person, error) {
	var p capacity.Person
	err := s.db.QueryRow(ctx, updateWeeklyHoursSQL, id, hours).Scan(&p.ID, &p.Name, &p.WeeklyHours)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, capacity.ErrNotFound
	}
	if err != nil {
		return p, fmt.Errorf("update weekly hours: %w", err)
	}
	return p, nil
}

const personExistsSQL = `SELECT EXISTS (SELECT 1 FROM people WHERE id = $1)`

// projectHoursSQL is weeklyAllocationSQL for one person and week, grouped by
// project instead of by week: same span collapsing, same weekday rule.
const projectHoursSQL = `
WITH spans AS (
    SELECT project_id,
           greatest(start_date, $2::date) AS first_day,
           least(end_date, $3::date)      AS last_day,
           sum(hours_per_day)             AS hours_per_day
    FROM assignments
    WHERE person_id = $1
      AND start_date <= $3::date
      AND end_date   >= $2::date
    GROUP BY project_id, start_date, end_date
)
SELECT p.id, p.name, sum(s.hours_per_day)::float8 AS hours
FROM spans s
JOIN projects p ON p.id = s.project_id
CROSS JOIN LATERAL (
    SELECT s.first_day + n AS d
    FROM generate_series(0, s.last_day - s.first_day) AS n
) AS day
WHERE extract(isodow FROM day.d) < 6
GROUP BY p.id, p.name
ORDER BY hours DESC, p.name`

func (s *Store) ProjectHours(ctx context.Context, personID int, week capacity.WeekRange) ([]capacity.ProjectHours, error) {
	var exists bool
	if err := s.db.QueryRow(ctx, personExistsSQL, personID).Scan(&exists); err != nil {
		return nil, fmt.Errorf("person exists: %w", err)
	}
	if !exists {
		return nil, capacity.ErrNotFound
	}

	rows, err := s.db.Query(ctx, projectHoursSQL, personID, week.From, week.To)
	if err != nil {
		return nil, fmt.Errorf("project hours: %w", err)
	}
	projects, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (capacity.ProjectHours, error) {
		var p capacity.ProjectHours
		err := r.Scan(&p.ID, &p.Name, &p.Hours)
		return p, err
	})
	if err != nil {
		return nil, fmt.Errorf("project hours: %w", err)
	}
	return projects, nil
}
