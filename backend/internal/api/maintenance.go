package api

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"cs2viewer.local/companion/internal/assetsetup"
)

func (s *Server) clear_storage(w http.ResponseWriter, r *http.Request, setup *assetsetup.Setup) {
	origin := r.Header.Get("Origin")
	if r.Header.Get("X-CS2-Viewer") != "1" || origin != "" && origin != "http://"+r.Host {
		fail(w, 403, "use the local viewer to clear storage")
		return
	}
	group := r.PathValue("group")
	select {
	case s.analysis_slots <- struct{}{}:
		defer func() { <-s.analysis_slots }()
	case <-r.Context().Done():
		return
	}
	removed := 0
	var err error
	var removed_ids []string
	switch group {
	case "demos", "cache":
		removed, removed_ids, err = s.clear_matches(group)
	case "maps", "players", "weapons", "sounds", "raw":
		removed, err = setup.Clear(group)
	default:
		fail(w, 404, "unknown storage group")
		return
	}
	if err != nil {
		message := err.Error()
		if !(errors.Is(err, assetsetup.ErrExportActive) || errors.Is(err, err_import_active)) {
			log.Printf("clear %s: %v", group, err)
			message = "Some files could not be cleared. Close open replays and retry."
		}
		if removed == 0 {
			fail(w, 409, message)
			return
		}
		send(w, 200, map[string]any{"removed": removed, "ids": removed_ids, "warning": message})
		return
	}
	send(w, 200, map[string]any{"removed": removed, "ids": removed_ids})
}

var err_import_active = errors.New("a demo is importing; wait for it to finish before clearing the library")

func (s *Server) clear_matches(group string) (int, []string, error) {
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		return 0, nil, err_import_active
	}
	dirs, err := os.ReadDir(s.data)
	if err != nil {
		return 0, nil, err
	}
	ids := []string{}
	count := 0
	var failed error
	for _, dir := range dirs {
		if !dir.IsDir() || !valid_id.MatchString(dir.Name()) {
			continue
		}
		if group == "cache" {
			path := filepath.Join(s.data, dir.Name(), "result.json")
			if err := os.Remove(path); err == nil {
				count++
			} else if !errors.Is(err, os.ErrNotExist) {
				failed = err
			}
			continue
		}
		temp, status, err := s.detach_match(dir.Name())
		if err != nil {
			if status != 404 {
				failed = err
			}
			continue
		}
		ids = append(ids, dir.Name())
		count++
		if err := os.RemoveAll(temp); err != nil {
			failed = fmt.Errorf("remove saved replay: %w", err)
		}
	}
	return count, ids, failed
}
