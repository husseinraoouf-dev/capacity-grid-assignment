package httpapi

import (
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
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
// Weeks has exactly one cell per entry, in the same order. People are only
// ids: names and hours come from /api/people, so a client can cache the two
// separately and fetch only the weeks it is missing.
type capacityResponse struct {
	From   string                 `json:"from"`
	To     string                 `json:"to"`
	Weeks  []string               `json:"weeks"`
	People []capacity.PersonCells `json:"people"`
}

// handleCapacity serves GET /api/capacity?from=&to=&ids=1,2,3
func (s *Server) handleCapacity(w http.ResponseWriter, r *http.Request) {
	rng, err := capacity.ParseWeekRange(r.URL.Query().Get("from"), r.URL.Query().Get("to"))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	ids, err := idList(r.URL.Query().Get("ids"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	people, err := s.svc.Cells(r.Context(), ids, rng)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	from, to, weeks := formatRange(rng)
	writeJSON(w, http.StatusOK, capacityResponse{From: from, To: to, Weeks: weeks, People: people})
}

type summaryResponse struct {
	From string `json:"from"`
	To   string `json:"to"`
	capacity.Summary
}

// handleSummary serves GET /api/capacity/summary?from=&to=[&q=]
func (s *Server) handleSummary(w http.ResponseWriter, r *http.Request) {
	v := r.URL.Query()
	rng, err := capacity.ParseWeekRange(v.Get("from"), v.Get("to"))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	sum, err := s.svc.Summary(r.Context(), v.Get("q"), rng)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, summaryResponse{From: rng.From.Format(time.DateOnly), To: rng.To.Format(time.DateOnly), Summary: sum})
}

// optionalRange parses from/to when either is present.
func optionalRange(r *http.Request) (*capacity.WeekRange, error) {
	v := r.URL.Query()
	if v.Get("from") == "" && v.Get("to") == "" {
		return nil, nil
	}
	rng, err := capacity.ParseWeekRange(v.Get("from"), v.Get("to"))
	if err != nil {
		return nil, err
	}
	return &rng, nil
}

// idList parses "1,2,3": 1 to maxPageSize positive ids.
func idList(raw string) ([]int, error) {
	if raw == "" {
		return nil, fmt.Errorf("ids is required, like ids=1,2,3")
	}
	parts := strings.Split(raw, ",")
	if len(parts) > maxPageSize {
		return nil, fmt.Errorf("at most %d ids per request", maxPageSize)
	}
	ids := make([]int, len(parts))
	for i, p := range parts {
		n, err := strconv.ParseInt(p, 10, 32)
		if err != nil || n < 1 {
			return nil, fmt.Errorf("ids must be positive integers separated by commas")
		}
		ids[i] = int(n)
	}
	return ids, nil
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
