package httpapi

import (
	"fmt"
	"math"
	"net/http"
	"strconv"
	"time"

	"capacity/api/internal/capacity"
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
	From   string                 `json:"from"`
	To     string                 `json:"to"`
	Weeks  []string               `json:"weeks"`
	Total  int                    `json:"total"`
	Limit  int                    `json:"limit"`
	Offset int                    `json:"offset"`
	People []capacity.PersonWeeks `json:"people"`
}

// handleCapacity serves GET /api/capacity?from=YYYY-MM-DD&to=YYYY-MM-DD
// with optional q (case-insensitive name substring), limit and offset.
func (s *Server) handleCapacity(w http.ResponseWriter, r *http.Request) {
	v := r.URL.Query()
	rng, err := capacity.ParseWeekRange(v.Get("from"), v.Get("to"))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	limit, offset, err := pageParams(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	page, err := s.svc.PeoplePage(r.Context(), v.Get("q"), limit, offset)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	people, err := s.svc.Weeks(r.Context(), page.People, rng)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}

	from, to, weeks := formatRange(rng)
	writeJSON(w, http.StatusOK, capacityResponse{
		From: from, To: to, Weeks: weeks,
		Total: page.Total, Limit: limit, Offset: offset,
		People: people,
	})
}

func pageParams(r *http.Request) (limit, offset int, err error) {
	v := r.URL.Query()
	if limit, err = intParam(v.Get("limit"), "limit", defaultPageSize, 1, maxPageSize); err != nil {
		return 0, 0, err
	}
	if offset, err = intParam(v.Get("offset"), "offset", 0, 0, math.MaxInt32); err != nil {
		return 0, 0, err
	}
	return limit, offset, nil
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

func formatRange(r capacity.WeekRange) (from, to string, weeks []string) {
	weeks = make([]string, len(r.Weeks))
	for i, w := range r.Weeks {
		weeks[i] = w.Format(time.DateOnly)
	}
	return r.From.Format(time.DateOnly), r.To.Format(time.DateOnly), weeks
}
