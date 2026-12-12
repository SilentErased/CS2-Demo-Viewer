package assetsetup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

var map_name = regexp.MustCompile(`^[a-z][a-z0-9_]{1,63}$`)

type Progress struct {
	Done  int    `json:"done"`
	Total int    `json:"total"`
	Label string `json:"label,omitempty"`
}

type State struct {
	Groups         Progress `json:"groups"`
	Items          Progress `json:"items"`
	Status         string   `json:"status"`
	Message        string   `json:"message,omitempty"`
	Stage          string   `json:"stage,omitempty"`
	Elapsed        int      `json:"elapsed_seconds,omitempty"`
	ViewerReady    bool     `json:"viewer_ready"`
	Missing        []string `json:"missing"`
	MissingWeapons []string `json:"missing_weapons,omitempty"`
}

type Setup struct {
	groups  Progress
	items   Progress
	timings []stage_timing
	mu      sync.Mutex
	states  map[string]State
	busy    string
	stage   string
	started time.Time
	assets  string
}

func New(assets string) *Setup {
	path, err := filepath.Abs(assets)
	if err != nil {
		path = assets
	}
	return &Setup{assets: path, states: make(map[string]State)}
}

type manifest_entry struct {
	Bytes int64  `json:"bytes"`
	File  string `json:"file"`
}

type asset_manifest struct {
	Files   map[string]manifest_entry
	CT      manifest_entry
	T       manifest_entry
	Weapons map[string]manifest_entry
	Arms    map[string]manifest_entry
	Atlases map[string]manifest_entry
	Banks   map[string]manifest_entry
	Sounds  map[string]json.RawMessage
}

func (s *Setup) HasKind(kind string) bool { return s.manifest_ready(kind, kind) }

func (s *Setup) manifest_ready(dir string, kind string) bool {
	data, err := os.ReadFile(filepath.Join(s.assets, dir, "manifest.json"))
	if err != nil {
		return false
	}
	var doc asset_manifest
	if err := json.Unmarshal(data, &doc); err != nil {
		return false
	}
	entry := func(name string, value manifest_entry) bool {
		if value.Bytes <= 0 || filepath.Base(name) != name {
			return false
		}
		info, err := os.Stat(filepath.Join(s.assets, dir, name))
		return err == nil && info.Mode().IsRegular() && info.Size() == value.Bytes
	}
	table := func(files map[string]manifest_entry, prefix, extension string) bool {
		if len(files) == 0 {
			return false
		}
		for name, value := range files {
			file := value.File
			if file == "" {
				file = prefix + name + extension
			}
			if !entry(file, value) {
				return false
			}
		}
		return true
	}
	switch kind {
	case "players":
		return entry("ct.glb", doc.CT) && entry("t.glb", doc.T)
	case "weapons":
		return table(doc.Weapons, "", ".glb")
	case "viewmodels":
		return entry("arms_ct.glb", doc.Arms["ct"]) && entry("arms_t.glb", doc.Arms["t"]) && table(doc.Weapons, "", ".glb")
	case "effects":
		return table(doc.Atlases, "", ".webp")
	case "sounds":
		return len(doc.Sounds) > 0 && table(doc.Banks, "", ".webm")
	default:
		if !entry("world.glb", doc.Files["world.glb"]) || !entry("hull.glb", doc.Files["hull.glb"]) {
			return false
		}
		return table(doc.Files, "", "")
	}
}

func (s *Setup) availability(level string) State {
	state := State{Missing: []string{}}
	world := s.manifest_ready(filepath.Join("maps", level), "map")
	players := s.manifest_ready("players", "players")
	state.ViewerReady = world && players
	if !world {
		state.Missing = append(state.Missing, "map")
	}
	if !players {
		state.Missing = append(state.Missing, "players")
	}
	if collision_size(filepath.Join(s.assets, "maps", level, "tactical_collision.bin")) == 0 {
		state.Missing = append(state.Missing, "analysis collision")
	}
	var weapon_manifest struct{ Missing []string }
	if data, err := os.ReadFile(filepath.Join(s.assets, "weapons", "manifest.json")); err == nil && json.Unmarshal(data, &weapon_manifest) == nil {
		state.MissingWeapons = weapon_manifest.Missing
	}
	for _, kind := range []string{"weapons", "viewmodels", "effects", "sounds"} {
		if !s.HasKind(kind) {
			state.Missing = append(state.Missing, kind)
		}
	}
	return state
}

func (s *Setup) Status(level string) State {
	if !map_name.MatchString(level) {
		return State{Status: "error", Message: "Invalid map name."}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status_locked(level)
}

func (s *Setup) status_locked(level string) State {
	state := s.availability(level)
	if s.busy == level {
		state.Status = "building"
		state.Stage = s.stage
		state.Elapsed = int(time.Since(s.started).Seconds())
		state.Groups, state.Items = s.groups, s.items
		return state
	}
	if len(state.Missing) == 0 {
		state.Status = "ready"
		if len(state.MissingWeapons) != 0 {
			state.Status = "partial"
			state.Message = "Some weapon models were unavailable from the current CS2 files. See assets/build.log."
		}
		return state
	}
	if previous, exists := s.states[level]; exists {
		state.Status, state.Message = previous.Status, previous.Message
		if state.ViewerReady {
			state.Status = "partial"
		} else {
			state.Status = "error"
		}
		return state
	}
	state.Status = "missing"
	return state
}

func (s *Setup) Start(ctx context.Context, level string, retry bool) State {
	if !map_name.MatchString(level) {
		return State{Status: "error", Message: "Invalid map name."}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy != "" && s.busy != level {
		return State{Status: "waiting", Message: "Another map is exporting. This map will start next."}
	}
	state := s.status_locked(level)
	if state.Status == "ready" || state.Status == "building" || (!retry && state.Status != "missing") {
		return state
	}
	s.busy = level
	s.stage = "Finding Steam and checking export tools"
	s.groups, s.items = Progress{}, Progress{}
	s.timings = nil
	s.started = time.Now()
	go func() {
		state := s.export(ctx, level, retry)
		s.save_timing(level, state.Status)
		s.mu.Lock()
		s.states[level] = state
		s.busy = ""
		s.mu.Unlock()
	}()
	state.Status, state.Stage = "building", s.stage
	return state
}

func project_dir() string {
	var directories []string
	if path, err := os.Executable(); err == nil {
		directories = append(directories, filepath.Dir(path))
	}
	if cwd, err := os.Getwd(); err == nil {
		directories = append(directories, cwd)
	}
	for _, dir := range directories {
		if info, err := os.Stat(filepath.Join(dir, "tools", "build-companion-assets.sh")); err == nil && info.Mode().IsRegular() {
			return dir
		}
	}
	return ""
}

func (s *Setup) export(parent context.Context, level string, retry bool) State {
	failed := func(message string) State { return State{Status: "error", Message: message} }
	dir := project_dir()
	if dir == "" {
		return failed("Extract the full viewer package. The companion could not find its tools folder.")
	}
	ctx, cancel := context.WithTimeout(parent, 2*time.Hour)
	defer cancel()
	var command *exec.Cmd
	if runtime.GOOS == "windows" {
		var err error
		command, err = windows_export(ctx, dir, s.assets, level, retry)
		if err != nil {
			return failed(err.Error())
		}
	} else {
		cs2 := os.Getenv("CS2_DIR")
		if cs2 == "" {
			dir, _ := os.UserHomeDir()
			cs2 = filepath.Join(dir, ".local/share/Steam/steamapps/common/Counter-Strike Global Offensive")
		}
		cli := os.Getenv("S2V_CLI")
		if cli == "" {
			cli = "-"
		}
		command = exec.CommandContext(ctx, "bash", filepath.Join(dir, "tools", "build-companion-assets.sh"), cs2, cli, level)
		command.Env = append(os.Environ(), "ASSETS_DIR="+s.assets)
		if retry {
			command.Env = append(command.Env, "CS2VIEWER_REPAIR=1")
		}
	}
	command.Dir = dir
	if err := os.MkdirAll(s.assets, 0700); err != nil {
		return failed("Cannot create the 3D assets directory.")
	}
	file, err := os.Create(filepath.Join(s.assets, "setup-"+level+".log"))
	if err != nil {
		return failed("Cannot create the asset setup log.")
	}
	defer file.Close()
	tail := log_tail{on_stage: func(stage string) {
		s.mu.Lock()
		s.stage = stage
		s.items = Progress{}
		s.mu.Unlock()
	}, on_progress: func(kind string, value Progress) {
		s.mu.Lock()
		if kind == "groups" {
			s.groups = value
		} else {
			s.items = value
		}
		s.mu.Unlock()
	}, on_timing: func(value stage_timing) {
		s.mu.Lock()
		s.timings = append(s.timings, value)
		s.mu.Unlock()
	}}
	output := io.MultiWriter(file, &tail)
	command.Stdout, command.Stderr = output, output
	err = command.Run()
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return failed("3D export timed out. Check the setup log in the assets folder.")
	}
	if err != nil {
		message := strings.TrimSpace(string(tail.data))
		if message != "" {
			return failed(message)
		}
		return failed(fmt.Sprintf("Could not export assets: %v", err))
	}
	return State{Status: "ready", Message: "Some export files are missing or did not pass the manifest checks. See assets/build.log for the failed stage."}
}

type log_tail struct {
	data        []byte
	remaining   []byte
	on_stage    func(string)
	on_progress func(string, Progress)
	on_timing   func(stage_timing)
}

func (t *log_tail) Write(p []byte) (int, error) {
	t.data = append(t.data, p...)
	if len(t.data) > 1800 {
		t.data = append(t.data[:0], t.data[len(t.data)-1800:]...)
	}
	t.remaining = append(t.remaining, p...)
	for {
		line, rest, ok := strings.Cut(string(t.remaining), "\n")
		if !ok {
			break
		}
		t.remaining = []byte(rest)
		line = strings.TrimSpace(line)
		if stage, ok := strings.CutPrefix(line, "[asset-stage] "); ok && t.on_stage != nil {
			t.on_stage(stage)
		}
		if timing, ok := strings.CutPrefix(line, "[asset-timing] "); ok && t.on_timing != nil {
			parts := strings.SplitN(timing, " ", 3)
			if len(parts) == 3 {
				seconds, err := strconv.Atoi(parts[0])
				if err == nil && seconds >= 0 {
					t.on_timing(stage_timing{Label: parts[2], Seconds: seconds, Failed: parts[1] != "0"})
				}
			}
		}
		if t.on_progress != nil {
			fields := strings.Fields(line)
			if len(fields) >= 3 && (fields[0] == "[asset-groups]" || fields[0] == "[asset-items]") {
				done, err_done := strconv.Atoi(fields[1])
				total, err_total := strconv.Atoi(fields[2])
				if err_done == nil && err_total == nil && done >= 0 && total > 0 && done <= total {
					kind := "items"
					if fields[0] == "[asset-groups]" {
						kind = "groups"
					}
					t.on_progress(kind, Progress{Done: done, Total: total, Label: strings.Join(fields[3:], " ")})
				}
			}
		}
	}
	if len(t.remaining) > 4096 {
		t.remaining = nil
	}
	return len(p), nil
}
