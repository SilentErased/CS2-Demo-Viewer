package api

import (
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"cs2viewer.local/companion/internal/model"
	"cs2viewer.local/companion/internal/storage"
)

type steam_profile struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

var steam_account = regexp.MustCompile(`"([0-9]{17})"\s*\{([^{}]*)\}`)
var steam_field = regexp.MustCompile(`(?i)"(accountname|personaname|mostrecent)"\s*"([^"]*)"`)

func steam_profiles(vdf, auto string) (profiles []steam_profile, active string) {
	profiles = []steam_profile{}
	recent := ""
	for _, account := range steam_account.FindAllStringSubmatch(vdf, -1) {
		props := map[string]string{}
		for _, field := range steam_field.FindAllStringSubmatch(account[2], -1) {
			props[strings.ToLower(field[1])] = field[2]
		}
		if auto != "" && strings.EqualFold(props["accountname"], auto) {
			active = account[1]
		}
		if props["mostrecent"] == "1" {
			recent = account[1]
		}
		profiles = append(profiles, steam_profile{ID: account[1], Name: props["personaname"]})
	}
	if active == "" {
		active = recent
	}
	if active == "" && len(profiles) == 1 {
		active = profiles[0].ID
	}
	return
}

func steam_identity(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+r.Host {
		fail(w, 403, "use the local viewer to read Steam identity")
		return
	}
	var locations []string
	auto := ""
	if runtime.GOOS == "windows" {
		get := func(name string) string {
			out, err := exec.CommandContext(r.Context(), "reg.exe", "query", `HKCU\Software\Valve\Steam`, "/v", name).Output()
			if err != nil {
				return ""
			}
			for _, line := range strings.Split(string(out), "\n") {
				if _, val, ok := strings.Cut(line, "REG_SZ"); ok {
					return strings.TrimSpace(val)
				}
			}
			return ""
		}
		auto = get("AutoLoginUser")
		if path := get("SteamPath"); path != "" {
			locations = append(locations, path)
		}
		if path := os.Getenv("ProgramFiles(x86)"); path != "" {
			locations = append(locations, filepath.Join(path, "Steam"))
		}
	} else if home, err := os.UserHomeDir(); err == nil {
		locations = []string{filepath.Join(home, ".local", "share", "Steam"), filepath.Join(home, ".steam", "steam"), filepath.Join(home, "Library", "Application Support", "Steam")}
	}
	profiles := []steam_profile{}
	active := ""
	for _, location := range locations {
		filename := filepath.Join(location, "config", "loginusers.vdf")
		if st, err := os.Stat(filename); err != nil || !st.Mode().IsRegular() || st.Size() > 1<<20 {
			continue
		}
		if data, err := os.ReadFile(filename); err == nil {
			profiles, active = steam_profiles(string(data), auto)
			break
		}
	}
	send(w, 200, map[string]any{"profiles": profiles, "active": active})
}

type library_entry struct {
	ID       string             `json:"id"`
	Map      string             `json:"map"`
	Rounds   int                `json:"rounds"`
	Imported time.Time          `json:"imported_at"`
	Result   *model.MatchResult `json:"result,omitempty"`
	Players  []model.Player     `json:"players"`
}

func (s *Server) library(w http.ResponseWriter, r *http.Request) {
	dirs, err := os.ReadDir(s.data)
	if err != nil {
		fail(w, 500, "match library is unavailable")
		return
	}
	entries := []library_entry{}
	for _, dir := range dirs {
		if !dir.IsDir() || !valid_id.MatchString(dir.Name()) {
			continue
		}
		folder := filepath.Join(s.data, dir.Name())
		file, err := os.Stat(filepath.Join(folder, "match.json"))
		if err != nil {
			continue
		}
		m, err := storage.Match(folder)
		if err != nil || m.ID != dir.Name() {
			continue
		}
		result := m.Result
		if result == nil {
			result = saved_result(folder)
		}
		players := m.Players
		if players == nil {
			players = []model.Player{}
		}
		entries = append(entries, library_entry{m.ID, m.Map, len(m.Rounds), file.ModTime(), result, players})
	}
	slices.SortFunc(entries, func(a, b library_entry) int { return b.Imported.Compare(a.Imported) })
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	offset = max(0, min(offset, len(entries)))
	end := min(offset+50, len(entries))
	send(w, 200, map[string]any{"matches": entries[offset:end], "total": len(entries)})
}

func saved_result(folder string) *model.MatchResult {
	data, err := os.ReadFile(filepath.Join(folder, "result.json"))
	if err != nil {
		return nil
	}
	var result model.MatchResult
	if json.Unmarshal(data, &result) != nil {
		return nil
	}
	return &result
}

func (s *Server) replay_result(w http.ResponseWriter, r *http.Request) {
	m, folder, ok := s.match(w, r)
	if !ok {
		return
	}
	if m.Result != nil {
		send(w, 200, m.Result)
		return
	}
	cache := filepath.Join(folder, "result.json")
	if result := saved_result(folder); result != nil {
		send(w, 200, result)
		return
	}
	select {
	case s.analysis_slots <- struct{}{}:
		defer func() { <-s.analysis_slots }()
	case <-r.Context().Done():
		return
	}
	var tracker model.ResultTracker
	for _, header := range m.Rounds {
		if r.Context().Err() != nil {
			return
		}
		round, err := storage.Round(folder, header.Number)
		if err != nil {
			fail(w, 500, "could not read match score")
			return
		}
		tracker.Add(round)
	}
	result := tracker.Result()
	if result != nil {
		if data, err := json.Marshal(result); err == nil {
			if f, err := os.CreateTemp(folder, ".result-*"); err == nil {
				name := f.Name()
				defer os.Remove(name)
				_, write_err := f.Write(data)
				if err := f.Close(); err == nil && write_err == nil {
					_ = os.Rename(name, cache)
				}
			}
		}
	}
	send(w, 200, result)
}
