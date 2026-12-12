package api

import (
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"cs2viewer.local/companion/internal/storage"
)

func (s *Server) delete_match(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	if r.Header.Get("X-CS2-Viewer") != "1" || origin != "" && origin != "http://"+r.Host {
		fail(w, 403, "use the local viewer to delete a demo")
		return
	}
	id := r.PathValue("id")
	if !valid_id.MatchString(id) {
		fail(w, 404, "match not found")
		return
	}
	select {
	case s.analysis_slots <- struct{}{}:
		defer func() { <-s.analysis_slots }()
	case <-r.Context().Done():
		return
	}
	temp, status, err := s.detach_match(id)
	if err != nil {
		fail(w, status, err.Error())
		return
	}
	if err := os.RemoveAll(temp); err != nil {
		log.Printf("remove saved data for %s: %v", id, err)
		send(w, http.StatusOK, map[string]any{"deleted": true, "warning": "Removed from the library. Some locked cache files could not be cleaned up."})
		return
	}
	send(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) detach_match(id string) (string, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if existing := s.jobs[id]; existing != nil && existing.status.State != "ready" && existing.status.State != "failed" {
		return "", 409, errors.New("this demo is still importing")
	}
	folder := filepath.Join(s.data, id)
	info, err := os.Lstat(folder)
	if err != nil || !info.IsDir() {
		return "", 404, errors.New("match not found")
	}
	match, err := storage.Match(folder)
	if err != nil || match.ID != id {
		return "", 404, errors.New("match not found")
	}
	temp, err := os.MkdirTemp(s.data, ".deleted-")
	if err != nil {
		return "", 500, errors.New("could not prepare the saved demo for deletion")
	}
	if err := os.Rename(folder, filepath.Join(temp, "match")); err != nil {
		_ = os.Remove(temp)
		log.Printf("detach saved data for %s: %v", id, err)
		return "", 409, errors.New("could not remove the demo. Close its replay and retry.")
	}
	delete(s.jobs, id)
	return temp, 200, nil
}
