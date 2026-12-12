package assetsetup

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
	"time"
)

type stage_timing struct {
	Label   string `json:"label"`
	Seconds int    `json:"seconds"`
	Failed  bool   `json:"failed,omitempty"`
}

type export_timing struct {
	Map     string         `json:"map"`
	Status  string         `json:"status"`
	Stage   string         `json:"stage,omitempty"`
	Seconds int            `json:"seconds"`
	At      time.Time      `json:"at"`
	Stages  []stage_timing `json:"stages,omitempty"`
}

type map_usage struct {
	Map          string   `json:"map"`
	Bytes        int64    `json:"bytes"`
	Optimization *float64 `json:"optimization_seconds,omitempty"`
}

type Usage struct {
	Active *export_timing  `json:"active,omitempty"`
	Recent []export_timing `json:"recent"`
	Maps   []map_usage     `json:"maps"`
}

func collision_size(path string) int64 {
	file, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return 0
	}
	var header [8]byte
	if _, err = io.ReadFull(file, header[:]); err != nil || string(header[:4]) != "TC01" {
		return 0
	}
	triangles := int64(binary.LittleEndian.Uint32(header[4:]))
	if triangles == 0 || info.Size() != 8+triangles*36 {
		return 0
	}
	return info.Size()
}

func (s *Setup) save_timing(level, status string) {
	s.mu.Lock()
	report := export_timing{Map: level, Status: status, Seconds: int(time.Since(s.started).Seconds()),
		At: time.Now(), Stages: slices.Clone(s.timings)}
	s.mu.Unlock()
	data, err := json.Marshal(report)
	if err != nil {
		return
	}
	file, err := os.CreateTemp(s.assets, ".timing-*")
	if err != nil {
		return
	}
	defer os.Remove(file.Name())
	_, write_err := file.Write(data)
	if close_err := file.Close(); write_err == nil && close_err == nil {
		os.Rename(file.Name(), filepath.Join(s.assets, "setup-"+level+".json"))
	}
}

func (s *Setup) Usage() Usage {
	usage := Usage{Recent: []export_timing{}, Maps: []map_usage{}}
	s.mu.Lock()
	if s.busy != "" {
		usage.Active = &export_timing{Map: s.busy, Status: "building", Stage: s.stage,
			Seconds: int(time.Since(s.started).Seconds()), At: s.started, Stages: slices.Clone(s.timings)}
	}
	s.mu.Unlock()
	root, err := os.OpenRoot(s.assets)
	if err != nil {
		return usage
	}
	defer root.Close()
	entries, _ := os.ReadDir(s.assets)
	for _, entry := range entries {
		name := entry.Name()
		if !entry.Type().IsRegular() || filepath.Ext(name) != ".json" || len(name) <= len("setup-.json") || name[:6] != "setup-" {
			continue
		}
		level := name[6 : len(name)-5]
		if !map_name.MatchString(level) {
			continue
		}
		var timing export_timing
		if data, err := root.ReadFile(name); err == nil && json.Unmarshal(data, &timing) == nil && timing.Map == level {
			usage.Recent = append(usage.Recent, timing)
		}
	}
	slices.SortFunc(usage.Recent, func(a, b export_timing) int { return b.At.Compare(a.At) })
	if len(usage.Recent) > 8 {
		usage.Recent = usage.Recent[:8]
	}
	maps, err := root.Open("maps")
	if err != nil {
		return usage
	}
	defer maps.Close()
	entries, _ = maps.ReadDir(-1)
	for _, entry := range entries {
		if !entry.IsDir() || !map_name.MatchString(entry.Name()) {
			continue
		}
		level := entry.Name()
		dir := "maps/" + level
		if !s.manifest_ready(dir, "map") {
			continue
		}
		var shrink struct{ Seconds *float64 }
		report, _ := root.ReadFile(dir + "/shrink.json")
		json.Unmarshal(report, &shrink)
		row := map_usage{Map: level, Optimization: shrink.Seconds}
		if files, err := root.Open(dir); err == nil {
			stats, _ := files.Readdir(-1)
			files.Close()
			for _, info := range stats {
				if info.Mode().IsRegular() {
					row.Bytes += info.Size()
				}
			}
		}
		usage.Maps = append(usage.Maps, row)
	}
	slices.SortFunc(usage.Maps, func(a, b map_usage) int {
		if a.Map < b.Map {
			return -1
		}
		if a.Map > b.Map {
			return 1
		}
		return 0
	})
	return usage
}
