// Package httpapi is the JSON-over-HTTP face of the capacity service:
// parsing, status codes and response shapes. Rules live in internal/capacity.
package httpapi

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"capacity/api/internal/capacity"
)

type Server struct {
	svc *capacity.Service
}

func New(svc *capacity.Service) *Server {
	return &Server{svc: svc}
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/people", s.handleListPeople)
	mux.HandleFunc("PATCH /api/people/{id}", s.handleUpdatePerson)
	mux.HandleFunc("GET /api/people/{id}/projects", s.handlePersonProjects)
	mux.HandleFunc("GET /api/capacity", s.handleCapacity)
	mux.HandleFunc("GET /api/capacity/summary", s.handleSummary)
	// etag inside compress: tags are of the plain JSON. See etag.
	return compress(etag(mux))
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	people, err := s.svc.Headcount(r.Context())
	if err != nil {
		writeServerError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "people": people})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError sends {"error": msg}.
func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// writeServiceError maps errors from the capacity service to responses.
// Server-side failures are logged in full and reported generically, so SQL
// details don't leak.
func writeServiceError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case capacity.IsInvalid(err):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, capacity.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	default:
		writeServerError(w, r, err)
	}
}

func writeServerError(w http.ResponseWriter, r *http.Request, err error) {
	log.Printf("%s %s: %v", r.Method, r.URL.Path, err)
	writeError(w, http.StatusInternalServerError, "internal error")
}
