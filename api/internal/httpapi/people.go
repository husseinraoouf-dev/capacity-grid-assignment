package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
)

type updatePersonRequest struct {
	WeeklyHours *float64 `json:"weeklyHours"`
}

// handleUpdatePerson serves PATCH /api/people/{id} with {"weeklyHours": n}.
func (s *Server) handleUpdatePerson(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	hours, err := decodeWeeklyHours(w, r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	p, err := s.svc.UpdateWeeklyHours(r.Context(), id, hours)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func pathID(r *http.Request) (int, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 32)
	if err != nil || id < 1 {
		return 0, errors.New("id must be a positive integer")
	}
	return int(id), nil
}

// decodeWeeklyHours reads a strict {"weeklyHours": n} body: one object, no
// unknown fields, a number present. Range checks belong to the service.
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
	return *req.WeeklyHours, nil
}
