package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
)

// maxWeeklyHours is every hour in a week; anything above is a typo.
const maxWeeklyHours = 168

type person struct {
	ID          int     `json:"id"`
	Name        string  `json:"name"`
	WeeklyHours float64 `json:"weeklyHours"`
}

type updatePersonRequest struct {
	WeeklyHours *float64 `json:"weeklyHours"`
}

// handleUpdatePerson serves PATCH /api/people/{id} with {"weeklyHours": n}.
//
// It returns the person as stored. It deliberately does not return capacity
// cells: those depend on the range and page the client is showing, so the
// client refetches what it displays (see web/src/CapacityGrid.tsx).
func (s *server) handleUpdatePerson(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 32)
	if err != nil || id < 1 {
		writeError(w, http.StatusBadRequest, "id must be a positive integer")
		return
	}
	hours, err := decodeWeeklyHours(w, r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	var p person
	err = s.db.QueryRow(r.Context(), updateWeeklyHoursSQL, id, hours).
		Scan(&p.ID, &p.Name, &p.WeeklyHours)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, fmt.Sprintf("person %d not found", id))
		return
	}
	if err != nil {
		writeServerError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func decodeWeeklyHours(w http.ResponseWriter, r *http.Request) (float64, error) {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10))
	dec.DisallowUnknownFields()

	var req updatePersonRequest
	if err := dec.Decode(&req); err != nil {
		return 0, errors.New(`body must be JSON like {"weeklyHours": 40}`)
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return 0, errors.New("body must contain a single JSON object")
	}
	if req.WeeklyHours == nil {
		return 0, errors.New("weeklyHours is required")
	}
	h := *req.WeeklyHours
	if h < 0 || h > maxWeeklyHours {
		return 0, fmt.Errorf("weeklyHours must be between 0 and %d", maxWeeklyHours)
	}
	return h, nil
}

const updateWeeklyHoursSQL = `
UPDATE people
SET weekly_hours = $2
WHERE id = $1
RETURNING id, name, weekly_hours::float8`
