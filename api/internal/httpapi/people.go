package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"

	"capacity/api/internal/capacity"
)

// peopleResponse is one page of people. NextCursor, passed back as after=,
// fetches the page that follows; it is null on the last page. Offset pages
// carry one too, so a client can move from offsets to cursors midway.
type peopleResponse struct {
	Total      int               `json:"total"`
	Limit      int               `json:"limit"`
	Offset     int               `json:"offset"`
	People     []capacity.Person `json:"people"`
	NextCursor *string           `json:"nextCursor"`
}

// handleListPeople serves GET /api/people?q=&limit=&offset= or
// ?q=&limit=&after=<nextCursor> and, with over=true&from=&to=, only people
// over capacity in that range.
func (s *Server) handleListPeople(w http.ResponseWriter, r *http.Request) {
	limit, offset, err := pageParams(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	q := capacity.PeopleQuery{Search: r.URL.Query().Get("q"), Limit: limit, Offset: offset}

	if raw := r.URL.Query().Get("after"); raw != "" {
		if r.URL.Query().Has("offset") {
			writeError(w, http.StatusBadRequest, "use after or offset, not both")
			return
		}
		after, err := decodeCursor(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		q.After = &after
	}

	if raw := r.URL.Query().Get("over"); raw != "" {
		over, err := strconv.ParseBool(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "over must be true or false")
			return
		}
		if over {
			rng, err := capacity.ParseWeekRange(r.URL.Query().Get("from"), r.URL.Query().Get("to"))
			if err != nil {
				writeError(w, http.StatusBadRequest, "over=true needs a range: "+err.Error())
				return
			}
			q.OverIn = &rng
		}
	}

	page, err := s.svc.People(r.Context(), q)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	resp := peopleResponse{Total: page.Total, Limit: limit, Offset: offset, People: page.People}
	if page.Next != nil {
		next := encodeCursor(*page.Next)
		resp.NextCursor = &next
	}
	writeJSON(w, http.StatusOK, resp)
}

type updatePersonRequest struct {
	WeeklyHours *float64 `json:"weeklyHours"`
}

// updatePersonResponse is the stored person and, when the request named a
// range, their cells across it under the new hours.
type updatePersonResponse struct {
	Person capacity.Person `json:"person"`
	From   string          `json:"from,omitempty"`
	To     string          `json:"to,omitempty"`
	Weeks  []string        `json:"weeks,omitempty"`
	Cells  []capacity.Cell `json:"cells,omitempty"`
}

// handleUpdatePerson serves PATCH /api/people/{id}[?from=&to=] with
// {"weeklyHours": n}.
func (s *Server) handleUpdatePerson(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	rng, err := optionalRange(r) // validated before anything is written
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	hours, err := decodeWeeklyHours(w, r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	p, cells, err := s.svc.UpdateWeeklyHours(r.Context(), id, hours, rng)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	resp := updatePersonResponse{Person: p}
	if rng != nil {
		resp.From, resp.To, resp.Weeks = formatRange(*rng)
		resp.Cells = cells
	}
	writeJSON(w, http.StatusOK, resp)
}

type projectsResponse struct {
	Week           string                  `json:"week"`
	AllocatedHours float64                 `json:"allocatedHours"`
	Projects       []capacity.ProjectHours `json:"projects"`
}

// handlePersonProjects serves GET /api/people/{id}/projects?week=YYYY-MM-DD
// (any day of the week): per-project hours behind one grid cell.
func (s *Server) handlePersonProjects(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	week, err := capacity.ParseWeek(r.URL.Query().Get("week"))
	if err != nil {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("week: %v", err))
		return
	}
	b, err := s.svc.Projects(r.Context(), id, week)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, projectsResponse{
		Week:           b.Week.Format(time.DateOnly),
		AllocatedHours: b.AllocatedHours,
		Projects:       b.Projects,
	})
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
